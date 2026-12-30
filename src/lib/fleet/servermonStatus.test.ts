// @vitest-environment node
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  ServerMonStatusZodSchema,
  collectServerMonStatus,
  parseServerMonEnv,
  parseSystemctlShow,
} from './servermonStatus';

function makeSpawn(output: string, code = 0, stderr = '') {
  return vi.fn(() => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    queueMicrotask(() => {
      if (output) child.stdout.emit('data', Buffer.from(output));
      if (stderr) child.stderr.emit('data', Buffer.from(stderr));
      child.emit('close', code);
    });
    return child;
  });
}

describe('servermonStatus', () => {
  it('parses PORT from /etc/servermon/env with default fallback', () => {
    expect(parseServerMonEnv(undefined).port).toBe(8912);
    expect(parseServerMonEnv('MONGO_URI=mongodb://db\nPORT=9001\n').port).toBe(9001);
    expect(parseServerMonEnv('PORT=not-a-number\n').port).toBe(8912);
  });

  it('parses active systemd service output', () => {
    const parsed = parseSystemctlShow(
      [
        'LoadState=loaded',
        'ActiveState=active',
        'UnitFileState=enabled',
        'FragmentPath=/etc/systemd/system/servermon.service',
        'WorkingDirectory=/opt/servermon/current',
      ].join('\n')
    );

    expect(parsed).toEqual({
      installed: true,
      serviceState: 'running',
      serviceEnabled: true,
      installDir: '/opt/servermon/current',
    });
  });

  it('maps missing systemd service to missing state', () => {
    const parsed = parseSystemctlShow('LoadState=not-found\nActiveState=inactive\n');
    expect(parsed.installed).toBe(false);
    expect(parsed.serviceState).toBe('missing');
    expect(parsed.serviceEnabled).toBe('unknown');
  });

  it('collects healthy status from systemd, env, and local health probe', async () => {
    const spawnImpl = makeSpawn(
      [
        'LoadState=loaded',
        'ActiveState=active',
        'UnitFileState=enabled',
        'WorkingDirectory=/opt/servermon',
      ].join('\n')
    );
    const status = await collectServerMonStatus({
      spawnImpl: spawnImpl as never,
      readFile: vi.fn().mockResolvedValue('PORT=9002\n'),
      fetchImpl: vi.fn().mockResolvedValue({ ok: true, status: 200 }),
      now: () => new Date('2026-04-29T00:00:00.000Z'),
    });

    expect(status).toMatchObject({
      installed: true,
      serviceName: 'servermon.service',
      serviceState: 'running',
      serviceEnabled: true,
      port: 9002,
      installDir: '/opt/servermon',
      healthUrl: 'http://127.0.0.1:9002/api/health/ping',
      healthStatus: 'healthy',
      lastCheckedAt: '2026-04-29T00:00:00.000Z',
    });
  });

  it('returns installed unhealthy when service exists but health probe fails', async () => {
    const status = await collectServerMonStatus({
      spawnImpl: makeSpawn('LoadState=loaded\nActiveState=failed\n') as never,
      readFile: vi.fn().mockResolvedValue(''),
      fetchImpl: vi.fn().mockRejectedValue(new Error('connection refused')),
      now: () => new Date('2026-04-29T00:00:00.000Z'),
    });

    expect(status.installed).toBe(true);
    expect(status.serviceState).toBe('failed');
    expect(status.healthStatus).toBe('unhealthy');
    expect(status.lastError).toContain('connection refused');
  });

  it('explains when an older release rejects the anonymous health probe', async () => {
    const status = await collectServerMonStatus({
      spawnImpl: makeSpawn('LoadState=loaded\nActiveState=active\n') as never,
      readFile: vi.fn().mockResolvedValue(''),
      fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 401 }),
    });
    expect(status.healthStatus).toBe('unhealthy');
    expect(status.lastError).toMatch(/401.*update/i);
  });

  it('handles PORT boundaries, invalid values, CRLF, and malformed env lines', () => {
    expect(parseServerMonEnv('').port).toBe(8912);
    expect(parseServerMonEnv('=ignored\nNO_EQUALS\nPORT=9005\r\n').port).toBe(9005);
    expect(parseServerMonEnv('PORT=1').port).toBe(1);
    expect(parseServerMonEnv('PORT=65535').port).toBe(65535);
    expect(parseServerMonEnv('PORT=0').port).toBe(8912);
    expect(parseServerMonEnv('PORT=65536').port).toBe(8912);
    expect(parseServerMonEnv('PORT=-1').port).toBe(8912);
    expect(parseServerMonEnv('PORT=8912.5').port).toBe(8912);
  });

  it('treats FragmentPath as installed and maps inactive, activating, and unknown states', () => {
    expect(
      parseSystemctlShow(
        'LoadState=not-found\r\nFragmentPath=/etc/systemd/system/servermon.service\r\nActiveState=inactive\r\nUnitFileState=disabled\r\n'
      )
    ).toEqual({
      installed: true,
      serviceState: 'stopped',
      serviceEnabled: false,
    });

    expect(
      parseSystemctlShow('LoadState=loaded\nActiveState=activating\nUnitFileState=static\n')
    ).toEqual({
      installed: true,
      serviceState: 'running',
      serviceEnabled: 'unknown',
    });

    expect(parseSystemctlShow('LoadState=loaded\nActiveState=deactivating\n')).toEqual({
      installed: true,
      serviceState: 'unknown',
      serviceEnabled: 'unknown',
    });
  });

  it('skips health probe and preserves stderr when service is not installed', async () => {
    const fetchImpl = vi.fn();
    const status = await collectServerMonStatus({
      spawnImpl: makeSpawn(
        'LoadState=not-found\nActiveState=inactive\n',
        1,
        'Unit servermon.service not found.\n'
      ) as never,
      readFile: vi.fn().mockResolvedValue('PORT=9010\n'),
      fetchImpl,
      now: () => new Date('2026-04-29T00:00:00.000Z'),
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(status).toEqual({
      installed: false,
      serviceName: 'servermon.service',
      serviceState: 'missing',
      serviceEnabled: 'unknown',
      port: 9010,
      healthUrl: 'http://127.0.0.1:9010/api/health/ping',
      healthStatus: 'unknown',
      lastCheckedAt: '2026-04-29T00:00:00.000Z',
      lastError: 'Unit servermon.service not found.',
    });
  });

  it('falls back to default port when reading /etc/servermon/env fails', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const status = await collectServerMonStatus({
      spawnImpl: makeSpawn('LoadState=loaded\nActiveState=active\n') as never,
      readFile: vi.fn().mockRejectedValue(new Error('ENOENT')),
      fetchImpl,
    });

    expect(status.port).toBe(8912);
    expect(status.healthUrl).toBe('http://127.0.0.1:8912/api/health/ping');
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://127.0.0.1:8912/api/health/ping',
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('reports generic HTTP status error for non-401 unhealthy responses', async () => {
    const status = await collectServerMonStatus({
      spawnImpl: makeSpawn('LoadState=loaded\nActiveState=active\n') as never,
      readFile: vi.fn().mockResolvedValue(''),
      fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 503 }),
    });

    expect(status.healthStatus).toBe('unhealthy');
    expect(status.lastError).toBe('health probe returned HTTP 503');
  });

  it('stringifies non-Error rejections from the health probe', async () => {
    const status = await collectServerMonStatus({
      spawnImpl: makeSpawn('LoadState=loaded\nActiveState=active\n') as never,
      readFile: vi.fn().mockResolvedValue(''),
      fetchImpl: vi.fn().mockRejectedValue('network down'),
    });

    expect(status.healthStatus).toBe('unhealthy');
    expect(status.lastError).toBe('network down');
  });

  it('recovers when spawn throws synchronously', async () => {
    const status = await collectServerMonStatus({
      spawnImpl: vi.fn(() => {
        throw new Error('systemctl unavailable');
      }) as never,
      readFile: vi.fn().mockResolvedValue(''),
      fetchImpl: vi.fn(),
    });

    expect(status.installed).toBe(false);
    expect(status.healthStatus).toBe('unknown');
    expect(status.lastError).toBe('systemctl unavailable');
  });

  it('captures child error events and ignores subsequent close events', async () => {
    const spawnImpl = vi.fn(() => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
      };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      queueMicrotask(() => {
        child.emit('error', new Error('ENOENT systemctl'));
        child.emit('close', 1);
      });
      return child;
    });

    const status = await collectServerMonStatus({
      spawnImpl: spawnImpl as never,
      readFile: vi.fn().mockResolvedValue(''),
      fetchImpl: vi.fn(),
    });

    expect(status.installed).toBe(false);
    expect(status.lastError).toBe('ENOENT systemctl');
  });

  it('settles when systemctl show exceeds the timeout', async () => {
    vi.useFakeTimers();
    try {
      const spawnImpl = vi.fn(() => {
        const child = new EventEmitter() as EventEmitter & {
          stdout: EventEmitter;
          stderr: EventEmitter;
        };
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        return child;
      });
      const fetchImpl = vi.fn();

      const promise = collectServerMonStatus({
        spawnImpl: spawnImpl as never,
        readFile: vi.fn().mockResolvedValue(''),
        fetchImpl,
        now: () => new Date('2026-04-29T00:00:00.000Z'),
      });

      await vi.advanceTimersByTimeAsync(5000);
      const status = await promise;

      expect(status.installed).toBe(false);
      expect(status.serviceState).toBe('missing');
      expect(status.healthStatus).toBe('unknown');
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('validates status payloads and applies default serviceName in ServerMonStatusZodSchema', () => {
    const parsed = ServerMonStatusZodSchema.parse({
      installed: true,
      serviceState: 'running',
      serviceEnabled: 'unknown',
      port: 8912,
      healthUrl: 'http://127.0.0.1:8912/api/health/ping',
      healthStatus: 'healthy',
      lastCheckedAt: '2026-04-29T00:00:00.000Z',
    });
    expect(parsed.serviceName).toBe('servermon.service');

    expect(ServerMonStatusZodSchema.safeParse({ ...parsed, port: 0 }).success).toBe(false);
    expect(ServerMonStatusZodSchema.safeParse({ ...parsed, port: 65536 }).success).toBe(false);
    expect(ServerMonStatusZodSchema.safeParse({ ...parsed, port: 8912.5 }).success).toBe(false);
    expect(ServerMonStatusZodSchema.safeParse({ ...parsed, serviceState: 'paused' }).success).toBe(
      false
    );
  });
});
