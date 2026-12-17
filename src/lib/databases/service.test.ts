/** @vitest-environment node */
import { describe, it, expect, vi } from 'vitest';
import {
  CreateManagedDatabaseSchema,
  mapManagedDatabaseToDTO,
  getExplorerIdleExpiresAt,
  isExplorerIdleExpired,
  DATABASE_EXPLORER_IDLE_TIMEOUT_MINUTES,
  waitForExplorerHttpReady,
} from './service';
import { seal, openSealed, nameFor, verifyContainer } from './runtime';
import type { IManagedDatabase } from '@/models/ManagedDatabase';
describe('database isolation', () => {
  const create = {
    templateId: 'postgres',
    version: '17',
    name: 'orders',
    port: 5432,
    username: 'orders',
    password: 'example-application-1',
    databaseName: 'orders',
  };
  it('requires private TLS and rejects runtime overrides', () => {
    expect(CreateManagedDatabaseSchema.parse(create)).toMatchObject({
      sslMode: 'require',
      publicRoute: false,
    });
    for (const fields of [
      { publicRoute: true },
      { sslMode: 'prefer' },
      { sslMode: 'disable' },
      { publicHost: 'bad\nfield' },
      { extraEnv: { POSTGRES_PASSWORD: 'override' } },
      { username: 'root' },
      { databaseName: 'postgres' },
    ])
      expect(CreateManagedDatabaseSchema.safeParse({ ...create, ...fields }).success).toBe(false);
  });
  it('binds ciphertext to the instance', () => {
    vi.stubEnv('SERVERMON_DATABASE_KEY', 'a'.repeat(64));
    try {
      const secret = seal('orders', create);
      expect(secret).not.toContain(create.password);
      expect(openSealed('orders', secret)).toEqual(create);
      expect(() => openSealed('different', secret)).toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('rejects stale binds and unrelated containers even when names match', () => {
    expect(nameFor('orders', 'explorer')).not.toBe(nameFor('explorer-orders'));
    const db = {
      _id: 'a',
      port: 5432,
      internalPort: 5432,
      templateId: 'postgres',
      dataPath: '/db/data',
    } as unknown as IManagedDatabase;
    const port = { HostIp: '127.0.0.1', HostPort: '5432' };
    const info = {
      Id: 'd'.repeat(64),
      State: { Running: true },
      Config: { Labels: { 'servermon.database': 'a', 'servermon.kind': 'db' } },
      HostConfig: { PortBindings: { '5432/tcp': [port] } },
      Mounts: [{ Source: '/db/data', Destination: '/var/lib/postgresql/data' }],
      RestartCount: 0,
    };
    const inspect = () => verifyContainer(JSON.stringify([info]), db);
    expect(inspect().Id).toBe(info.Id);
    port.HostIp = '0.0.0.0';
    expect(inspect).toThrow('binding');
    port.HostIp = '127.0.0.1';
    info.Config.Labels['servermon.kind'] = 'explorer';
    expect(inspect).toThrow('ownership');
  });
  it('maps persisted records to DTOs with masked connection strings and fleet warning text', () => {
    const dto = mapManagedDatabaseToDTO({
      _id: { toString: () => 'db-1' },
      name: 'Customer MySQL',
      slug: 'customer-mysql',
      templateId: 'mysql',
      version: '8',
      image: 'mysql:8',
      host: 'db.example.com',
      port: 3307,
      internalPort: 3306,
      username: 'app',
      password: 'mysql-pass',
      databaseName: 'customers',
      dataPath: '/var/lib/servermon/databases/customer-mysql/data',
      publicRoute: true,
      bindAddress: '0.0.0.0',
      sslMode: 'require',
      restartPolicy: 'unless-stopped',
      status: 'running',
      logs: ['created mysql-pass'],
      explorerLogs: ['PGWEB_DATABASE_URL=postgres://app:mysql-pass@host'],
      createdAt: new Date('2026-05-07T10:00:00.000Z'),
      updatedAt: new Date('2026-05-07T10:01:00.000Z'),
    });

    expect(dto.connection.maskedUri).toBe(
      'mysql://app:********@db.example.com:3307/customers?ssl-mode=VERIFY_IDENTITY&ssl-ca=ca.crt'
    );
    expect(dto.connection.uri).toBeUndefined();
    expect(JSON.stringify(dto)).not.toContain('mysql-pass');
    expect(dto.explorer.idleTimeoutMinutes).toBe(DATABASE_EXPLORER_IDLE_TIMEOUT_MINUTES);
  });

  it('calculates database explorer idle expiration from the last access time', () => {
    const record = {
      explorerStatus: 'running' as const,
      explorerPort: 49152,
      explorerStartedAt: new Date('2026-05-07T10:00:00.000Z'),
      explorerLastAccessedAt: new Date('2026-05-07T10:10:00.000Z'),
      explorerIdleTimeoutMinutes: 30,
    };

    expect(getExplorerIdleExpiresAt(record)?.toISOString()).toBe('2026-05-07T10:40:00.000Z');
    expect(isExplorerIdleExpired(record, new Date('2026-05-07T10:39:59.000Z'))).toBe(false);
    expect(isExplorerIdleExpired(record, new Date('2026-05-07T10:40:00.000Z'))).toBe(true);
  });

  it('waits for the explorer HTTP listener before marking it ready', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:49152'))
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:49152'))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));
    const sleeper = vi.fn().mockResolvedValue(undefined);

    await waitForExplorerHttpReady(49152, {
      attempts: 3,
      intervalMs: 10,
      path: '/api/modules/databases/db-1/explore/proxy/',
      fetcher,
      sleeper,
    });

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenCalledWith(
      'http://127.0.0.1:49152/api/modules/databases/db-1/explore/proxy/',
      {
        method: 'GET',
        redirect: 'manual',
        signal: expect.any(AbortSignal),
      }
    );
    expect(sleeper).toHaveBeenCalledTimes(2);
  });

  it('keeps explorer readiness pointed at root when no upstream path is provided', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('ok', { status: 200 }));

    await waitForExplorerHttpReady(49152, {
      attempts: 1,
      fetcher,
    });

    expect(fetcher).toHaveBeenCalledWith('http://127.0.0.1:49152/', {
      method: 'GET',
      redirect: 'manual',
      signal: expect.any(AbortSignal),
    });
  });
});
