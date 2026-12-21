/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getTemperatures } from './temperatures';

const sysfs = vi.hoisted(() => new Map<string, string>());
const unreadableDirs = vi.hoisted(() => new Set<string>());

vi.mock('node:fs/promises', () => ({
  readdir: async (path: string) => {
    if (unreadableDirs.has(path)) throw new Error('ENOENT');
    const prefix = `${path}/`;
    const entries = [
      ...new Set(
        [...sysfs.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => key.slice(prefix.length).split('/')[0])
      ),
    ];
    if (entries.length === 0) throw new Error('ENOENT');
    return entries;
  },
  readFile: async (path: string) => {
    if (!sysfs.has(path)) throw new Error('Unavailable');
    return sysfs.get(path) as string;
  },
}));

describe('getTemperatures', () => {
  const originalPlatform = process.platform;

  beforeEach(() => {
    sysfs.clear();
    unreadableDirs.clear();
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
  });

  it('returns empty defaults on non-Linux platforms', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    sysfs.set('/sys/class/hwmon/hwmon0/name', 'coretemp');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_input', '55000');

    await expect(getTemperatures()).resolves.toEqual({
      cpuTemperature: { main: 0, cores: [], max: 0, socket: [] },
      temperatureSensors: [],
    });
  });

  it('returns empty defaults when sysfs root has no readable sensors', async () => {
    await expect(getTemperatures('/custom/sys')).resolves.toEqual({
      cpuTemperature: { main: 0, cores: [], max: 0, socket: [] },
      temperatureSensors: [],
    });
  });

  it('parses coretemp package and core channels with natural numeric ordering', async () => {
    sysfs.set('/sys/class/hwmon/hwmon0/name', 'coretemp\n');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_label', 'Package id 0');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_input', '62000\n');
    sysfs.set('/sys/class/hwmon/hwmon0/temp10_label', 'Core 10');
    sysfs.set('/sys/class/hwmon/hwmon0/temp10_input', '58000');
    sysfs.set('/sys/class/hwmon/hwmon0/temp2_label', 'Core 2');
    sysfs.set('/sys/class/hwmon/hwmon0/temp2_input', '65000');
    sysfs.set('/sys/class/hwmon/hwmon0/temp_ignored', '99000');

    const result = await getTemperatures();

    expect(result.cpuTemperature).toEqual({
      main: 62,
      cores: [65, 58],
      max: 65,
      socket: [62],
    });
    expect(result.temperatureSensors).toEqual([
      { label: 'coretemp · Package id 0', value: 62 },
      { label: 'Core 2', value: 65 },
      { label: 'Core 10', value: 58 },
    ]);
  });

  it('disambiguates repeated chip names across multiple hwmon devices', async () => {
    sysfs.set('/sys/class/hwmon/hwmon10/name', 'coretemp');
    sysfs.set('/sys/class/hwmon/hwmon10/temp1_label', 'Core 0');
    sysfs.set('/sys/class/hwmon/hwmon10/temp1_input', '51000');
    sysfs.set('/sys/class/hwmon/hwmon2/name', 'coretemp');
    sysfs.set('/sys/class/hwmon/hwmon2/temp1_label', 'Core 0');
    sysfs.set('/sys/class/hwmon/hwmon2/temp1_input', '49000');

    const result = await getTemperatures();

    expect(result.temperatureSensors).toEqual([
      { label: 'coretemp (hwmon2) · Core 0', value: 49 },
      { label: 'coretemp (hwmon10) · Core 0', value: 51 },
    ]);
    expect(result.cpuTemperature).toEqual({
      main: 51,
      cores: [49, 51],
      max: 51,
      socket: [],
    });
  });

  it('falls back to device and channel names when chip name or label is missing', async () => {
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_input', '42000');

    const result = await getTemperatures();

    expect(result.temperatureSensors).toEqual([{ label: 'hwmon0 · temp1', value: 42 }]);
    expect(result.cpuTemperature).toEqual({ main: 0, cores: [], max: 0, socket: [] });
  });

  it('skips malformed, blank, and below-absolute-zero readings while allowing negative Celsius', async () => {
    sysfs.set('/sys/class/hwmon/hwmon0/name', 'k10temp');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_label', 'Tctl');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_input', '-5500');
    sysfs.set('/sys/class/hwmon/hwmon0/temp2_label', 'BadZero');
    sysfs.set('/sys/class/hwmon/hwmon0/temp2_input', '-273151');
    sysfs.set('/sys/class/hwmon/hwmon0/temp3_label', 'BadText');
    sysfs.set('/sys/class/hwmon/hwmon0/temp3_input', 'N/A');
    sysfs.set('/sys/class/hwmon/hwmon0/temp4_label', 'Empty');
    sysfs.set('/sys/class/hwmon/hwmon0/temp4_input', '   ');
    sysfs.set('/sys/class/hwmon/hwmon0/temp5_label', 'ExactZeroK');
    sysfs.set('/sys/class/hwmon/hwmon0/temp5_input', '-273150');

    const result = await getTemperatures();

    expect(result.temperatureSensors).toEqual([
      { label: 'k10temp · Tctl', value: -5.5 },
      { label: 'k10temp · ExactZeroK', value: -273.15 },
    ]);
    expect(result.cpuTemperature).toEqual({
      main: -5.5,
      cores: [],
      max: -5.5,
      socket: [-5.5],
    });
  });

  it('falls back to thermal zones when no hwmon readings exist', async () => {
    sysfs.set('/sys/class/thermal/thermal_zone0/type', 'x86_pkg_temp');
    sysfs.set('/sys/class/thermal/thermal_zone0/temp', '48000');
    sysfs.set('/sys/class/thermal/thermal_zone1/type', 'acpitz');
    sysfs.set('/sys/class/thermal/thermal_zone1/temp', '36000');
    sysfs.set('/sys/class/thermal/thermal_zone2/temp', '31000');

    const result = await getTemperatures();

    expect(result.temperatureSensors).toEqual([
      { label: 'x86_pkg_temp · Temperature', value: 48 },
      { label: 'acpitz · Temperature', value: 36 },
      { label: 'thermal_zone2 · Temperature', value: 31 },
    ]);
    expect(result.cpuTemperature).toEqual({
      main: 48,
      cores: [],
      max: 48,
      socket: [48],
    });
  });

  it('only supplements CPU thermal zones when non-CPU hwmon readings already exist', async () => {
    sysfs.set('/sys/class/hwmon/hwmon0/name', 'nvme');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_label', 'Composite');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_input', '39000');
    sysfs.set('/sys/class/thermal/thermal_zone0/type', 'cpu-thermal');
    sysfs.set('/sys/class/thermal/thermal_zone0/temp', '54000');
    sysfs.set('/sys/class/thermal/thermal_zone1/type', 'acpitz');
    sysfs.set('/sys/class/thermal/thermal_zone1/temp', '35000');

    const result = await getTemperatures();

    expect(result.temperatureSensors).toEqual([
      { label: 'nvme · Composite', value: 39 },
      { label: 'cpu-thermal · Temperature', value: 54 },
    ]);
    expect(result.cpuTemperature).toEqual({
      main: 54,
      cores: [],
      max: 54,
      socket: [54],
    });
  });

  it('skips thermal zones when a CPU hwmon chip is already present', async () => {
    sysfs.set('/sys/class/hwmon/hwmon0/name', 'zenpower');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_label', 'Tdie');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_input', '60000');
    sysfs.set('/sys/class/thermal/thermal_zone0/type', 'x86_pkg_temp');
    sysfs.set('/sys/class/thermal/thermal_zone0/temp', '70000');

    const result = await getTemperatures();

    expect(result.temperatureSensors).toEqual([{ label: 'zenpower · Tdie', value: 60 }]);
    expect(result.cpuTemperature).toEqual({
      main: 60,
      cores: [],
      max: 60,
      socket: [],
    });
  });

  it('supports custom sysfs root paths and ignores unreadable hwmon directories', async () => {
    unreadableDirs.add('/alt/sys/hwmon/hwmon0');
    sysfs.set('/alt/sys/hwmon/hwmon0/name', 'coretemp');
    sysfs.set('/alt/sys/hwmon/hwmon1/name', 'cpu_temp');
    sysfs.set('/alt/sys/hwmon/hwmon1/temp1_input', '47500');

    const result = await getTemperatures('/alt/sys');

    expect(result.temperatureSensors).toEqual([{ label: 'cpu_temp · temp1', value: 47.5 }]);
    expect(result.cpuTemperature).toEqual({
      main: 47.5,
      cores: [],
      max: 47.5,
      socket: [],
    });
  });

  it('uses the highest socket reading for main while tracking a higher core reading in max', async () => {
    sysfs.set('/sys/class/hwmon/hwmon0/name', 'coretemp');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_label', 'Package id 0');
    sysfs.set('/sys/class/hwmon/hwmon0/temp1_input', '55000');
    sysfs.set('/sys/class/hwmon/hwmon0/temp2_label', 'Package id 1');
    sysfs.set('/sys/class/hwmon/hwmon0/temp2_input', '61000');
    sysfs.set('/sys/class/hwmon/hwmon0/temp3_label', 'Core 0');
    sysfs.set('/sys/class/hwmon/hwmon0/temp3_input', '68000');

    const result = await getTemperatures();

    expect(result.cpuTemperature).toEqual({
      main: 61,
      cores: [68],
      max: 68,
      socket: [55, 61],
    });
  });
});
