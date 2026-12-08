/** @vitest-environment node */
import si from 'systeminformation';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  getCliDisk,
  getCliProcess,
  listCliDisks,
  listCliProcesses,
  readCliDiskHealth,
  readCliProcessSummary,
} from './host-inventory';

vi.mock('systeminformation', () => ({
  default: { fsSize: vi.fn(), diskLayout: vi.fn(), processes: vi.fn() },
}));

const disks = [
  {
    mount: '/mnt/data',
    type: 'nfs',
    fs: 'internal:/data',
    size: 100,
    used: 50,
    available: 50,
    use: 50,
    rw: true,
  },
  {
    mount: '/',
    type: 'ext4',
    fs: '/dev/root',
    size: 100,
    used: 75,
    available: 25,
    use: 75,
    rw: true,
  },
];
type Process = Awaited<ReturnType<typeof si.processes>>['list'][number];
function processRow(pid: number, name: string, cpu: number, memRss: number): Process {
  return {
    pid,
    name,
    cpu,
    memRss,
    parentPid: 1,
    mem: 1,
    state: 'running',
    cpuu: 0,
    cpus: 0,
    priority: 0,
    memVsz: 0,
    nice: 0,
    started: '',
    tty: '',
    user: 'private-user',
    command: 'private command',
    params: 'private argument',
    path: '/private/bin',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(si.fsSize).mockResolvedValue(disks);
  vi.mocked(si.processes).mockResolvedValue({
    all: 4,
    running: 3,
    blocked: 0,
    sleeping: 1,
    unknown: 0,
    list: [
      processRow(42, 'node private-argument', 10, 800),
      processRow(4, 'worker', 20, 400),
      processRow(3, 'worker-daemon', 20, 200),
      processRow(99, 'app=private-value', 0, 0),
    ],
  });
});

it('looks up exact mounts without passing CLI input to the system collector', async () => {
  expect((await listCliDisks()).map(({ mount }) => mount)).toEqual(['/', '/mnt/data']);
  expect(await getCliDisk('/mnt/data')).toEqual({
    mount: '/mnt/data',
    type: 'nfs',
    totalBytes: 100,
    usedBytes: 50,
    availableBytes: 50,
    usePercent: 50,
  });
  expect(await getCliDisk('/mnt')).toBeNull();
  expect(vi.mocked(si.fsSize).mock.calls).toEqual([[], [], []]);
});

it('projects device health without including identifying hardware fields', async () => {
  vi.mocked(si.diskLayout).mockResolvedValue([
    {
      device: '/dev/sda',
      type: 'SSD',
      name: 'Storage',
      size: 100,
      smartStatus: '',
      temperature: null,
      serialNum: 'private-serial',
      vendor: '',
      bytesPerSector: 0,
      totalCylinders: 0,
      totalHeads: 0,
      totalSectors: 0,
      totalTracks: 0,
      tracksPerCylinder: 0,
      sectorsPerTrack: 0,
      firmwareRevision: '',
      interfaceType: '',
    },
  ]);
  expect(await readCliDiskHealth()).toEqual([
    {
      device: '/dev/sda',
      type: 'SSD',
      model: 'Storage',
      totalBytes: 100,
      smartStatus: 'unknown',
      temperatureCelsius: null,
    },
  ]);
});

it('ranks by resource usage and searches process names or exact PIDs', async () => {
  expect((await listCliProcesses({ sort: 'cpu', limit: 2 })).map(({ pid }) => pid)).toEqual([3, 4]);
  expect((await listCliProcesses({ sort: 'memory', limit: 2 })).map(({ pid }) => pid)).toEqual([
    42, 4,
  ]);
  expect(
    (await listCliProcesses({ sort: 'cpu', search: 'WORKER', limit: 10 })).map(({ pid }) => pid)
  ).toEqual([3, 4]);
  expect(
    (await listCliProcesses({ sort: 'cpu', search: '4', limit: 10 })).map(({ pid }) => pid)
  ).toEqual([4]);
});

it('returns process usage, an executable name, and aggregate counts without command arguments', async () => {
  expect(await getCliProcess(42)).toEqual({
    pid: 42,
    parentPid: 1,
    name: 'node',
    state: 'running',
    cpuPercent: 10,
    memoryPercent: 1,
    residentMemoryBytes: 819200,
  });
  expect(await getCliProcess(99)).toHaveProperty('name', null);
  expect(await getCliProcess(100)).toBeNull();
  expect(await readCliProcessSummary()).toEqual({
    total: 4,
    running: 3,
    blocked: 0,
    sleeping: 1,
    unknown: 0,
  });
});
