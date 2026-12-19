/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFile } from 'node:child_process';
import os from 'node:os';
import { hardwareService } from './service';

const sysfs = vi.hoisted(() => new Map<string, string>());
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  readdir: async (path: string) => {
    const prefix = path + '/';
    return [
      ...new Set(
        [...sysfs.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => key.slice(prefix.length).split('/')[0])
      ),
    ];
  },
  readFile: async (path: string) => {
    if (!sysfs.has(path)) throw new Error('Unavailable');
    return sysfs.get(path);
  },
}));

// Mock child_process
vi.mock('node:child_process', () => ({
  execFile: vi.fn(),
}));

// Mock os
vi.mock('node:os', () => ({
  default: {
    cpus: vi.fn(),
    totalmem: vi.fn(),
    freemem: vi.fn(),
    release: vi.fn().mockReturnValue('5.15.0'),
    arch: vi.fn().mockReturnValue('x64'),
    hostname: vi.fn().mockReturnValue('test-host'),
    uptime: vi.fn().mockReturnValue(12345),
  },
  cpus: vi.fn(),
  totalmem: vi.fn(),
  freemem: vi.fn(),
  release: vi.fn().mockReturnValue('5.15.0'),
  arch: vi.fn().mockReturnValue('x64'),
  hostname: vi.fn().mockReturnValue('test-host'),
  uptime: vi.fn().mockReturnValue(12345),
  __esModule: true,
}));

describe('HardwareService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sysfs.clear();
    vi.stubGlobal('process', { ...process, platform: 'linux' });

    // Default OS mocks
    (os.cpus as unknown as ReturnType<typeof vi.fn>).mockReturnValue([
      { model: 'Intel Core i7', speed: 2800 },
    ]);
    (os.totalmem as unknown as ReturnType<typeof vi.fn>).mockReturnValue(16 * 1024 * 1024 * 1024);
    (os.freemem as unknown as ReturnType<typeof vi.fn>).mockReturnValue(8 * 1024 * 1024 * 1024);
  });

  const mockExec = (outputs: Record<string, string | Error>) => {
    (
      execFile as unknown as { mockImplementation: (fn: (...a: unknown[]) => void) => void }
    ).mockImplementation((...args: unknown[]) => {
      const cmd = args[0] as string;
      const cmdArgs = args[1] as string[];
      const callback = args[args.length - 1] as (
        err: Error | null,
        result: { stdout: string; stderr: string }
      ) => void;

      const fullCmd = `${cmd} ${cmdArgs.join(' ')}`;
      for (const [key, value] of Object.entries(outputs)) {
        if (fullCmd.includes(key)) {
          if (value instanceof Error) {
            callback(value, { stdout: '', stderr: value.message });
          } else {
            callback(null, { stdout: value, stderr: '' });
          }
          return;
        }
      }
      callback(null, { stdout: '', stderr: '' });
    });
  };

  describe('getSnapshot (Linux)', () => {
    beforeEach(() => {
      vi.stubGlobal('process', { ...process, platform: 'linux' });
    });

    it('should return live snapshot with correctly parsed hardware data', async () => {
      sysfs.set('/sys/class/thermal/thermal_zone0/type', 'x86_pkg_temp');
      sysfs.set('/sys/class/thermal/thermal_zone0/temp', '45000');
      mockExec({
        'dmidecode -t memory':
          'Memory Device\nSize: 8 GB\nType: DDR4\nSpeed: 3200\nManufacturer: Crucial\n',
        'lsblk -Jb': JSON.stringify({
          blockdevices: [
            {
              name: 'sda',
              type: 'disk',
              size: '500107862016',
              model: 'Samsung SSD',
              serial: 'SN123',
              tran: 'sata',
            },
          ],
        }),
        'lspci -vmm': 'Class: VGA compatible controller\nVendor: NVIDIA\nDevice: RTX 3080\n',
        lsusb: 'Bus 001 Device 002: ID 1234:5678 Generic Keyboard\n',
      });

      const snapshot = await hardwareService.getSnapshot();

      expect(snapshot.source).toBe('live');
      expect(snapshot.cpu.manufacturer).toBe('Intel');
      expect(snapshot.cpuTemperature.main).toBe(45);
      expect(snapshot.cpuTemperature.cores).toEqual([]);
      expect(snapshot.memoryLayout).toHaveLength(1);
      expect(snapshot.memoryLayout[0].size).toBe(8192 * 1024 * 1024);
      expect(snapshot.disks).toHaveLength(1);
      expect(snapshot.disks[0].serialNum).toBe('SN123');
      expect(snapshot.gpus).toHaveLength(1);
      expect(snapshot.usb).toHaveLength(1);
      expect(snapshot.usb[0].name).toContain('Generic Keyboard');
    });

    it('fills available DMI fields without requiring privileged identifiers', async () => {
      mockExec({});
      sysfs.set('/sys/class/dmi/id/sys_vendor', 'Example Systems\n');
      sysfs.set('/sys/class/dmi/id/product_name', 'Rack 1');
      sysfs.set('/sys/class/dmi/id/product_serial', 'private');
      sysfs.set('/sys/class/dmi/id/board_name', 'Board A');
      sysfs.set('/sys/class/dmi/id/bios_version', '2.3');
      const snapshot = await hardwareService.getSnapshot();
      expect(snapshot.source).toBe('live');
      expect(snapshot.system).toMatchObject({
        manufacturer: 'Example Systems',
        model: 'Rack 1',
        serial: '',
      });
      expect(snapshot.baseboard).toMatchObject({ manufacturer: '', model: 'Board A' });
      expect(snapshot.bios).toMatchObject({ vendor: '', version: '2.3' });
    });

    it('reports every temperature input and keeps device temperatures out of CPU stats', async () => {
      mockExec({});
      const add = (device: number, name: string, files: Record<string, string>) => {
        const path = `/sys/class/hwmon/hwmon${device}`;
        sysfs.set(path + '/name', name);
        for (const [key, value] of Object.entries(files)) sysfs.set(path + '/' + key, value);
      };
      add(0, 'pch_cannonlake', { temp1_input: '55000' });
      add(1, 'coretemp', { temp1_label: 'Package id 0', temp1_input: '45000' });
      const cores = [44, 44, 44, 43, 45, 42];
      cores.forEach((temp, i) =>
        add(1, 'coretemp', {
          [`temp${i + 2}_label`]: `Core ${i}`,
          [`temp${i + 2}_input`]: String(temp * 1000),
        })
      );
      add(2, 'nvme', {
        temp1_input: '37850',
        temp1_label: 'Composite',
        temp1_crit: '84800',
        temp2_input: '37850',
        temp2_label: 'Sensor 1',
        temp3_input: '35850',
        temp3_label: 'Sensor 2',
        temp4_input: 'invalid',
      });
      add(3, 'BAT0', { in0_input: '12700', power1_input: '0' });
      const snapshot = await hardwareService.getSnapshot();
      expect(snapshot.cpuTemperature).toEqual({ main: 45, cores, max: 45, socket: [45] });
      expect(snapshot.temperatureSensors).toHaveLength(11);
      expect(snapshot.temperatureSensors).toContainEqual({ label: 'Core 5', value: 42 });
      expect(snapshot.temperatureSensors).toContainEqual({
        label: 'nvme · Sensor 2',
        value: 35.85,
      });
    });

    it('does not treat a chipset zone as a CPU', async () => {
      mockExec({});
      sysfs.set('/sys/class/thermal/thermal_zone0/type', 'pch_cannonlake');
      sysfs.set('/sys/class/thermal/thermal_zone0/temp', '55000');
      const snapshot = await hardwareService.getSnapshot();
      expect(snapshot.cpuTemperature.main).toBe(0);
      expect(snapshot.temperatureSensors).toEqual([
        { label: 'pch_cannonlake · Temperature', value: 55 },
      ]);
    });

    it('should fallback to mock data if hardware detection fails completely', async () => {
      (os.cpus as unknown as ReturnType<typeof vi.fn>).mockReturnValue([]);
      mockExec({
        lsblk: new Error('lsblk not found'),
      });

      const snapshot = await hardwareService.getSnapshot();
      expect(snapshot.source).toBe('mock');
    });
  });

  describe('getSnapshot (Darwin)', () => {
    beforeEach(() => {
      vi.stubGlobal('process', { ...process, platform: 'darwin' });
      (os.cpus as unknown as ReturnType<typeof vi.fn>).mockReturnValue([
        { model: 'Apple M1', speed: 3200 },
      ]);
    });

    it('should return live snapshot for macOS', async () => {
      mockExec({
        'diskutil list': '<string>/dev/disk0</string>\n',
        'system_profiler SPUSBDataType': '    Apple Internal Keyboard / Trackpad:\n',
      });

      const snapshot = await hardwareService.getSnapshot();

      expect(snapshot.source).toBe('live');
      expect(snapshot.cpu.manufacturer).toBe('Apple');
      expect(snapshot.disks).toHaveLength(1);
      expect(snapshot.disks[0].device).toBe('/dev/disk0');
      expect(snapshot.usb).toHaveLength(1);
      expect(snapshot.usb[0].name).toBe('Apple Internal Keyboard / Trackpad');
    });
  });
});
