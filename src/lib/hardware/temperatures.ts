import { readdir, readFile } from 'node:fs/promises';
import type { CpuTemperature, TemperatureSensor } from '@/modules/hardware/types';

// Individual channels may be offline or unreadable, even on a working device.
async function read(path: string) {
  return readFile(path, 'utf8')
    .then((value) => value.trim())
    .catch(() => '');
}

async function entries(path: string, pattern: RegExp) {
  const names = await readdir(path).catch(() => []);
  return names
    .filter((name) => pattern.test(name))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

async function readChannel(path: string, device: string, chip: string, label: string) {
  const raw = await read(path);
  if (!/^-?\d+$/.test(raw)) return [];
  const value = Number(raw) / 1000;
  if (value < -273.15 || !Number.isFinite(value)) return [];
  return [{ device, chip, label, value }];
}

async function readHwmon(root: string, device: string) {
  const path = `${root}/hwmon/${device}`;
  const inputs = await entries(path, /^temp\d+_input$/);
  const chip = (await read(`${path}/name`)) || device;
  const channels = await Promise.all(
    inputs.map(async (input) => {
      const channel = input.replace('_input', '');
      const label = (await read(`${path}/${channel}_label`)) || channel;
      return readChannel(`${path}/${input}`, device, chip, label);
    })
  );
  return channels.flat();
}

export async function getTemperatures(root = '/sys/class') {
  const cpuTemperature: CpuTemperature = { main: 0, cores: [], max: 0, socket: [] };
  const temperatureSensors: TemperatureSensor[] = [];
  if (process.platform !== 'linux') return { cpuTemperature, temperatureSensors };

  const devices = await entries(`${root}/hwmon`, /^hwmon\d+$/);
  const readings = (await Promise.all(devices.map((device) => readHwmon(root, device)))).flat();
  const isCpu = (chip: string) =>
    /^(coretemp|k10temp|zenpower|k8temp|x86_pkg_temp|cpu[-_]thermal|cpu[-_]temp)$/i.test(chip);

  // Thermal zones often mirror hwmon. Only supplement missing CPU data.
  if (!readings.some((sensor) => isCpu(sensor.chip))) {
    const zones = await entries(`${root}/thermal`, /^thermal_zone\d+$/);
    const fallback = await Promise.all(
      zones.map(async (device) => {
        const path = `${root}/thermal/${device}`;
        const chip = (await read(`${path}/type`)) || device;
        if (readings.length && !isCpu(chip)) return [];
        return readChannel(`${path}/temp`, device, chip, 'Temperature');
      })
    );
    readings.push(...fallback.flat());
  }

  const cpuValues: number[] = [];
  const chips = new Map<string, Set<string>>();
  for (const { chip, device } of readings) {
    if (!chips.has(chip)) chips.set(chip, new Set());
    chips.get(chip)?.add(device);
  }
  for (const { chip, device, label, value } of readings) {
    const repeated = (chips.get(chip)?.size ?? 0) > 1;
    const name = repeated ? `${chip} (${device})` : chip;
    const core = chip === 'coretemp' && /^Core \d+$/.test(label);
    temperatureSensors.push({ label: core && !repeated ? label : `${name} · ${label}`, value });
    if (!isCpu(chip)) continue;
    cpuValues.push(value);
    if (core) cpuTemperature.cores.push(value);
    if (/^(Package id \d+|Tctl|Temperature)$/i.test(label)) cpuTemperature.socket.push(value);
  }
  if (cpuValues.length) {
    cpuTemperature.max = Math.max(...cpuValues);
    cpuTemperature.main = cpuTemperature.socket.length
      ? Math.max(...cpuTemperature.socket)
      : cpuTemperature.max;
  }
  return { cpuTemperature, temperatureSensors };
}
