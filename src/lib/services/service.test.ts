/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFile } from 'node:child_process';
import { servicesService } from './service';
import connectDB from '@/lib/db';
import ServiceAlert from '@/models/ServiceAlert';

// Mock child_process
vi.mock('node:child_process', () => ({
  execFile: vi.fn(),
}));

// Mock Database
vi.mock('@/lib/db', () => ({
  default: vi.fn().mockResolvedValue(undefined),
  __esModule: true,
}));

// Mock MongoDB Model
vi.mock('@/models/ServiceAlert', () => ({
  default: {
    findOneAndUpdate: vi.fn(),
    updateMany: vi.fn(),
    find: vi.fn().mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    }),
  },
  __esModule: true,
}));

// Mock systeminformation
vi.mock('systeminformation', () => ({
  mem: vi.fn().mockResolvedValue({ total: 16 * 1024 * 1024 * 1024 }),
}));

describe('servicesService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const mockExec = (outputs: Record<string, string | Error>) => {
    vi.mocked(execFile).mockImplementation((command, args, _options, callback) => {
      const fullCmd = `${command} ${(args ?? []).join(' ')}`;
      for (const [key, value] of Object.entries(outputs)) {
        if (fullCmd.includes(key)) {
          if (value instanceof Error) {
            callback?.(value, '', value.message);
          } else {
            callback?.(null, value, '');
          }
          return null as never;
        }
      }
      callback?.(null, '', '');
      return null as never;
    });
  };

  describe('performAction', () => {
    it('should execute start action correctly', async () => {
      mockExec({ 'systemctl --version': 'systemd 245' });
      const result = await servicesService.performAction('test-service', 'start');
      expect(result.success).toBe(true);
    });

    it('should return failure if systemctl fails', async () => {
      mockExec({
        'systemctl --version': 'systemd 245',
        'systemctl start': new Error('Failed to start'),
      });
      const result = await servicesService.performAction('test-service', 'start');
      expect(result.success).toBe(false);
      expect(result.message).toContain('Failed to start');
    });

    it('passes option terminator -- before the unit name', async () => {
      mockExec({ 'systemctl --version': 'systemd 245' });
      await servicesService.performAction('nginx', 'reload');
      expect(execFile).toHaveBeenCalledWith(
        'systemctl',
        ['reload', '--', 'nginx.service'],
        expect.any(Object),
        expect.any(Function)
      );
    });

    it('rejects invalid service names without invoking systemctl', async () => {
      const result = await servicesService.performAction('--root=/tmp', 'start');
      expect(result).toEqual({ success: false, message: 'Invalid service name' });
      expect(execFile).not.toHaveBeenCalled();
    });
  });

  describe('getServiceLogs', () => {
    it('returns empty logs for invalid service names without invoking journalctl', async () => {
      const logs = await servicesService.getServiceLogs('--no-pager', 10);
      expect(logs).toEqual([]);
      expect(execFile).not.toHaveBeenCalled();
    });

    it('clamps non-positive lines safely when calling journalctl', async () => {
      mockExec({ 'systemctl --version': 'systemd 245', journalctl: '' });
      await servicesService.getServiceLogs('test-service', -5);
      expect(execFile).toHaveBeenCalledWith(
        'journalctl',
        ['-u', 'test-service.service', '-n', '100', '--no-pager', '-o', 'json'],
        expect.any(Object),
        expect.any(Function)
      );
    });
    it('should parse journalctl JSON output correctly', async () => {
      const mockLogs = [
        JSON.stringify({
          __REALTIME_TIMESTAMP: '1625097600000000',
          PRIORITY: '6',
          MESSAGE: 'Log message 1',
        }),
        JSON.stringify({
          __REALTIME_TIMESTAMP: '1625097660000000',
          PRIORITY: '3',
          MESSAGE: 'Error message',
        }),
      ].join('\n');

      mockExec({
        'systemctl --version': 'systemd 245',
        journalctl: mockLogs,
      });

      const logs = await servicesService.getServiceLogs('test-service', 10);
      expect(logs).toHaveLength(2);
      expect(logs[0].message).toBe('Log message 1');
      expect(logs[1].priority).toBe('err');
    });
  });

  describe('getSnapshot', () => {
    it('should combine systemd data into a snapshot', async () => {
      mockExec({
        'systemctl --version': 'systemd 245',
        'list-units --type=service': 'test.service loaded active running Test Service\n',
        show:
          [
            'Id=test.service',
            'Description=Test Service',
            'LoadState=loaded',
            'ActiveState=active',
            'SubState=running',
            'MainPID=1234',
            'CPUUsageNSec=500000000',
            'MemoryCurrent=104857600',
            'UnitFileState=enabled',
          ].join('\n') + '\n\n',
        'list-timers': '2021-07-01 12:00:00 UTC  1h ago  test.timer  test.service\n',
      });

      const snapshot = await servicesService.getSnapshot();
      expect(snapshot.systemdAvailable).toBe(true);
      expect(snapshot.services).toHaveLength(1);
      expect(snapshot.services[0].name).toBe('test');
    });

    it('reads the actual timer target and distinguishes missing next and last runs', async () => {
      mockExec({
        'systemctl --version': 'systemd 245',
        'list-timers': [
          'Sat 2026-12-19 13:00:00 UTC  2h 3min Sat 2026-12-19 09:00:00 UTC 1h 57min ago backup.timer archive.service',
          '- - Fri 2026-12-18 07:00:00 UTC  1 day ago   old.timer old.service',
          'Sun 2026-12-20 04:30:00 UTC 17h left - - fresh.timer  fresh.service',
        ].join('\n'),
      });
      const { timers } = await servicesService.getSnapshot();
      expect(timers).toMatchObject([
        {
          name: 'backup.timer',
          activates: 'archive.service',
          nextRun: '2026-12-19T13:00:00Z',
          lastRun: '2026-12-19T09:00:00Z',
        },
        { name: 'old.timer', nextRun: '', lastRun: '2026-12-18T07:00:00Z' },
        { name: 'fresh.timer', nextRun: '2026-12-20T04:30:00Z', lastRun: '' },
      ]);
    });

    it('ranks CPU history by CPU even if another service uses more memory', async () => {
      mockExec({
        'systemctl --version': 'systemd 245',
        'list-units': 'small.service loaded active running\nlarge.service loaded active running',
        show: 'Id=large.service\nLoadState=loaded\nMemoryCurrent=500000\nCPUUsageNSec=100000000\n\nId=small.service\nLoadState=loaded\nMemoryCurrent=100\nCPUUsageNSec=900000000',
      });
      const { history } = await servicesService.getSnapshot();
      expect(history.at(-1)?.services.map((sample) => sample.name)).toEqual(['small', 'large']);
    });

    it('should fallback to mock data if systemd is unavailable', async () => {
      vi.mocked(execFile).mockImplementation((_command, _args, _options, callback) => {
        callback?.(new Error('command not found'), '', '');
        return null as never;
      });

      vi.resetModules();
      const { servicesService: FreshService } = await import('./service');

      const snapshot = await FreshService.getSnapshot();
      expect(snapshot.source).toBe('mock');
      expect(snapshot.services.length).toBeGreaterThan(0);
    });

    it('should perform alert evaluation for failed services', async () => {
      mockExec({
        'systemctl --version': 'systemd 245',
        'list-units --type=service': 'failed.service loaded failed failed Failed Service\n',
        show:
          [
            'Id=failed.service',
            'Description=Failed Service',
            'LoadState=loaded',
            'ActiveState=failed',
            'SubState=failed',
            'MainPID=0',
            'CPUUsageNSec=0',
            'MemoryCurrent=0',
            'UnitFileState=enabled',
          ].join('\n') + '\n\n',
      });

      await servicesService.getSnapshot();
      expect(connectDB).toHaveBeenCalled();
      expect(ServiceAlert.findOneAndUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ fingerprint: 'svc-failed:failed' }),
        expect.any(Object),
        expect.any(Object)
      );
    });
  });
});
