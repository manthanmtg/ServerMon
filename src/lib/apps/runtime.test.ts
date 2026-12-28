/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import {
  getManagedAppLogs,
  getManagedAppRuntime,
  parseJournalJsonLogs,
  parseSystemdRuntimeSnapshot,
  toAppLogServiceEntry,
} from './runtime';

describe('apps runtime helpers', () => {
  it('maps app slugs to systemd service names', () => {
    expect(toAppLogServiceEntry('lifeos').serviceName).toBe('servermon-app-lifeos.service');
  });

  describe('parseSystemdRuntimeSnapshot', () => {
    it('parses systemd service resource fields into an app runtime snapshot', () => {
      const snapshot = parseSystemdRuntimeSnapshot(
        'servermon-app-lifeos.service',
        [
          'Id=servermon-app-lifeos.service',
          'ActiveState=active',
          'SubState=running',
          'MainPID=4242',
          'MemoryCurrent=134217728',
          'CPUUsageNSec=25000000000',
          'NRestarts=2',
          'ActiveEnterTimestamp=Wed 2026-05-06 12:00:00 UTC',
        ].join('\n'),
        {
          totalMemoryBytes: 10737418240,
          nowMs: new Date('2026-05-06T12:02:00.000Z').getTime(),
          checkedAt: '2026-05-06T12:02:01.000Z',
        }
      );

      expect(snapshot).toMatchObject({
        available: true,
        serviceName: 'servermon-app-lifeos.service',
        activeState: 'active',
        subState: 'running',
        mainPid: 4242,
        memoryBytes: 134217728,
        memoryPercent: 1.25,
        restartCount: 2,
        checkedAt: '2026-05-06T12:02:01.000Z',
      });
      expect(snapshot.uptimeSeconds).toBe(120);
      expect(snapshot.cpuPercent).toBeGreaterThan(0);
    });

    it('treats the unset systemd memory sentinel as zero bytes and percent', () => {
      const snapshot = parseSystemdRuntimeSnapshot(
        'servermon-app-demo.service',
        'ActiveState=inactive\nSubState=dead\nMemoryCurrent=18446744073709551615',
        {
          totalMemoryBytes: 1073741824,
          nowMs: Date.parse('2026-05-06T12:00:00.000Z'),
        }
      );

      expect(snapshot).toMatchObject({
        memoryBytes: 0,
        memoryPercent: 0,
        checkedAt: '2026-05-06T12:00:00.000Z',
      });
    });

    it('defaults missing fields and ignores malformed lines', () => {
      const snapshot = parseSystemdRuntimeSnapshot(
        'servermon-app-demo.service',
        ['line-without-equals', '=missing-key', 'MainPID=not-a-number', 'NRestarts=NaN'].join('\n'),
        {
          totalMemoryBytes: 1073741824,
          nowMs: Date.parse('2026-05-06T12:00:00.000Z'),
        }
      );

      expect(snapshot).toEqual({
        available: true,
        serviceName: 'servermon-app-demo.service',
        activeState: 'unknown',
        subState: 'unknown',
        mainPid: 0,
        cpuPercent: 0,
        memoryBytes: 0,
        memoryPercent: 0,
        uptimeSeconds: 0,
        restartCount: 0,
        checkedAt: '2026-05-06T12:00:00.000Z',
      });
    });

    it.each([
      [
        'inactive service',
        'ActiveState=inactive\nActiveEnterTimestamp=Wed 2026-05-06 11:00:00 UTC',
      ],
      ['n/a timestamp', 'ActiveState=active\nActiveEnterTimestamp=n/a'],
      ['invalid timestamp', 'ActiveState=active\nActiveEnterTimestamp=not-a-date'],
      ['future timestamp', 'ActiveState=active\nActiveEnterTimestamp=Wed 2026-05-06 13:00:00 UTC'],
    ])('reports zero uptime for %s', (_label, raw) => {
      const snapshot = parseSystemdRuntimeSnapshot('servermon-app-demo.service', raw, {
        nowMs: Date.parse('2026-05-06T12:00:00.000Z'),
      });

      expect(snapshot.uptimeSeconds).toBe(0);
    });

    it('caps cpuPercent at 100 and avoids dividing by zero total memory', () => {
      const snapshot = parseSystemdRuntimeSnapshot(
        'servermon-app-demo.service',
        'ActiveState=active\nMemoryCurrent=512\nCPUUsageNSec=999999999999999',
        {
          totalMemoryBytes: 0,
          nowMs: Date.parse('2026-05-06T12:00:00.000Z'),
        }
      );

      expect(snapshot.cpuPercent).toBe(100);
      expect(snapshot.memoryBytes).toBe(512);
      expect(snapshot.memoryPercent).toBe(0);
    });
  });

  describe('parseJournalJsonLogs', () => {
    it('parses journalctl JSON logs and skips malformed rows', () => {
      const logs = parseJournalJsonLogs(
        [
          JSON.stringify({
            __REALTIME_TIMESTAMP: '1778068800000000',
            PRIORITY: '3',
            MESSAGE: 'App failed to boot',
            _PID: '4242',
          }),
          'not-json',
        ].join('\n'),
        'servermon-app-lifeos.service'
      );

      expect(logs).toEqual([
        {
          timestamp: '2026-05-06T12:00:00.000Z',
          priority: 'err',
          message: 'App failed to boot',
          unit: 'servermon-app-lifeos.service',
          pid: 4242,
        },
      ]);
    });

    it('maps all syslog priorities including emerg (0) and falls back to info', () => {
      const expected = [
        ['0', 'emerg'],
        ['1', 'alert'],
        ['2', 'crit'],
        ['3', 'err'],
        ['4', 'warning'],
        ['5', 'notice'],
        ['6', 'info'],
        ['7', 'debug'],
        ['99', 'info'],
        [undefined, 'info'],
      ] as const;

      const raw = expected
        .map(([priority], index) =>
          JSON.stringify({
            __REALTIME_TIMESTAMP: String(1778068800000000 + index * 1000),
            ...(priority !== undefined ? { PRIORITY: priority } : {}),
            MESSAGE: `msg-${index}`,
          })
        )
        .join('\n');

      const logs = parseJournalJsonLogs(raw, 'servermon-app-demo.service');
      expect(logs.map((entry) => entry.priority)).toEqual(expected.map(([, level]) => level));
    });

    it('omits invalid pids, coerces non-string messages, skips blanks, and synthesizes timestamps', () => {
      const logs = parseJournalJsonLogs(
        [
          '',
          '   ',
          JSON.stringify({ MESSAGE: { nested: true }, _PID: '0' }),
          JSON.stringify({ MESSAGE: 'neg-pid', _PID: '-5' }),
          JSON.stringify({ MESSAGE: 'bad-pid', _PID: 'abc' }),
        ].join('\n'),
        'servermon-app-demo.service'
      );

      expect(logs).toHaveLength(3);
      expect(logs[0]?.message).toBe('');
      expect(logs[0]).not.toHaveProperty('pid');
      expect(logs[1]).not.toHaveProperty('pid');
      expect(logs[2]).not.toHaveProperty('pid');
      for (const entry of logs) {
        expect(Number.isNaN(Date.parse(entry.timestamp))).toBe(false);
        expect(entry.priority).toBe('info');
        expect(entry.unit).toBe('servermon-app-demo.service');
      }
    });

    it('skips non-object JSON lines and mismatched journal field types', () => {
      const logs = parseJournalJsonLogs(
        [
          'null',
          '[]',
          '"plain-string"',
          '42',
          'true',
          JSON.stringify({ __REALTIME_TIMESTAMP: 1778068800000000, MESSAGE: 'bad-ts-type' }),
          JSON.stringify({ PRIORITY: { nested: true }, MESSAGE: 'bad-priority-type' }),
          JSON.stringify({ _PID: ['4242'], MESSAGE: 'bad-pid-type' }),
          JSON.stringify({
            __REALTIME_TIMESTAMP: 'not-a-number',
            PRIORITY: 4,
            MESSAGE: 'fallback-ts',
            _PID: 101,
          }),
          JSON.stringify({
            __REALTIME_TIMESTAMP: '999999999999999999999999',
            PRIORITY: '6',
            MESSAGE: 'out-of-range-ts',
          }),
        ].join('\n'),
        'servermon-app-demo.service'
      );

      expect(logs).toHaveLength(2);
      expect(logs[0]).toMatchObject({
        priority: 'warning',
        message: 'fallback-ts',
        unit: 'servermon-app-demo.service',
        pid: 101,
      });
      expect(Number.isNaN(Date.parse(logs[0]?.timestamp ?? ''))).toBe(false);
      expect(logs[1]).toMatchObject({
        priority: 'info',
        message: 'out-of-range-ts',
        unit: 'servermon-app-demo.service',
      });
      expect(Number.isNaN(Date.parse(logs[1]?.timestamp ?? ''))).toBe(false);
    });
  });

  describe('getManagedAppRuntime', () => {
    it('queries systemctl show and returns a parsed runtime snapshot', async () => {
      const runner = vi
        .fn()
        .mockResolvedValue('ActiveState=active\nSubState=running\nMainPID=101\nNRestarts=0\n');

      const snapshot = await getManagedAppRuntime({ slug: 'lifeos' }, runner);

      expect(runner).toHaveBeenCalledWith('systemctl', [
        'show',
        'servermon-app-lifeos.service',
        '--property=Id,ActiveState,SubState,MainPID,MemoryCurrent,CPUUsageNSec,NRestarts,ActiveEnterTimestamp',
      ]);
      expect(snapshot).toMatchObject({
        available: true,
        serviceName: 'servermon-app-lifeos.service',
        activeState: 'active',
        subState: 'running',
        mainPid: 101,
      });
    });

    it('returns an unavailable snapshot with the thrown Error message', async () => {
      const runner = vi.fn().mockRejectedValue(new Error('systemctl failed'));

      const snapshot = await getManagedAppRuntime({ slug: 'lifeos' }, runner);

      expect(snapshot.available).toBe(false);
      expect(snapshot.serviceName).toBe('servermon-app-lifeos.service');
      expect(snapshot.error).toBe('systemctl failed');
      expect(Number.isNaN(Date.parse(snapshot.checkedAt))).toBe(false);
    });

    it('falls back to a generic error message for non-Error rejections', async () => {
      const runner = vi.fn().mockRejectedValue('boom');

      const snapshot = await getManagedAppRuntime({ slug: 'lifeos' }, runner);

      expect(snapshot).toMatchObject({
        available: false,
        serviceName: 'servermon-app-lifeos.service',
        error: 'Runtime inspection unavailable',
      });
    });
  });

  describe('getManagedAppLogs', () => {
    it('queries journalctl with default line count and parses entries', async () => {
      const runner = vi.fn().mockResolvedValue(
        JSON.stringify({
          __REALTIME_TIMESTAMP: '1778068800000000',
          PRIORITY: '6',
          MESSAGE: 'started',
        })
      );

      const logs = await getManagedAppLogs({ slug: 'lifeos' }, undefined, runner);

      expect(runner).toHaveBeenCalledWith(
        'journalctl',
        ['-u', 'servermon-app-lifeos.service', '-n', '200', '--no-pager', '-o', 'json'],
        10000
      );
      expect(logs).toEqual([
        {
          timestamp: '2026-05-06T12:00:00.000Z',
          priority: 'info',
          message: 'started',
          unit: 'servermon-app-lifeos.service',
        },
      ]);
    });

    it.each([
      [0, '1'],
      [-20, '1'],
      [50, '50'],
      [999, '500'],
    ])('clamps requested lines %d to %s', async (input, expected) => {
      const runner = vi.fn().mockResolvedValue('');

      await getManagedAppLogs({ slug: 'lifeos' }, input, runner);

      expect(runner).toHaveBeenCalledWith(
        'journalctl',
        ['-u', 'servermon-app-lifeos.service', '-n', expected, '--no-pager', '-o', 'json'],
        10000
      );
    });
  });
});
