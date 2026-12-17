/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockStartExplorer, mockStopExplorer } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockStartExplorer: vi.fn(),
  mockStopExplorer: vi.fn(),
}));

vi.mock('@/lib/databases/auth', () => ({
  databaseActor: async () => {
    if (await mockGetSession()) return 'testuser';
    const { DatabaseFault } = await import('@/lib/databases/runtime');
    throw new DatabaseFault('Unauthorized', 401);
  },
}));
vi.mock('@/lib/databases/service', () => ({
  startManagedDatabaseExplorer: mockStartExplorer,
  stopManagedDatabaseExplorer: mockStopExplorer,
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { DELETE, POST } from './route';

describe('/api/modules/databases/[id]/explore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('SERVERMON_DATABASE_EXPLORER_ORIGIN', 'https://*.tools.example.net');
    vi.stubEnv('SERVERMON_DATABASE_APP_ORIGIN', 'https://hub.example.org');
  });

  it('requires admin access to start an explorer', async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await POST(
      new Request('https://hub.example.org', { headers: { Origin: 'https://hub.example.org' } }),
      {
        params: Promise.resolve({ id: 'aaaaaaaaaaaaaaaaaaaaaaaa' }),
      }
    );

    expect(res.status).toBe(401);
    expect(mockStartExplorer).not.toHaveBeenCalled();
  });

  it('starts the managed explorer and returns a single-use handoff', async () => {
    mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
    mockStartExplorer.mockResolvedValue({
      status: 'running',
      startedAt: new Date().toISOString(),
      kind: 'mongo-express',
      proxyPath: '/api/modules/databases/db-1/explore/proxy/',
    });

    const res = await POST(
      new Request('https://hub.example.org', { headers: { Origin: 'https://hub.example.org' } }),
      {
        params: Promise.resolve({ id: 'aaaaaaaaaaaaaaaaaaaaaaaa' }),
      }
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(mockStartExplorer).toHaveBeenCalledWith('aaaaaaaaaaaaaaaaaaaaaaaa', 'testuser');
    expect(json.explorer.proxyPath).toBeUndefined();
    expect(json.grant.ticket).toHaveLength(64);
    expect(json.grant.url).toContain('.tools.example.net/');
  });

  it('sanitizes sidecar diagnostics when startup fails', async () => {
    mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
    mockStartExplorer.mockResolvedValue({
      status: 'failed',
      kind: 'pgweb',
      logs: [
        '[2026-05-08T07:00:00.000Z] Explorer requested for Main Postgres',
        '[2026-05-08T07:00:01.000Z] ERROR: Explorer did not become ready',
      ],
    });

    const res = await POST(
      new Request('https://hub.example.org', { headers: { Origin: 'https://hub.example.org' } }),
      {
        params: Promise.resolve({ id: 'aaaaaaaaaaaaaaaaaaaaaaaa' }),
      }
    );
    const json = await res.json();

    expect(res.status).toBe(503);
    expect(json.error).toBe('Database explorer failed to start');
    expect(json.explorer).toBeUndefined();
  });
  it('does not start without origin isolation', async () => {
    mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
    vi.stubEnv('SERVERMON_DATABASE_EXPLORER_ORIGIN', undefined);
    const res = await POST(new Request('https://hub.example.org'), {
      params: Promise.resolve({ id: 'aaaaaaaaaaaaaaaaaaaaaaaa' }),
    });
    expect(res.status).toBe(503);
    expect(mockStartExplorer).not.toHaveBeenCalled();
  });

  it('stops the managed explorer', async () => {
    mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
    mockStopExplorer.mockResolvedValue({ status: 'stopped' });

    const res = await DELETE(
      new Request('https://hub.example.org', { headers: { Origin: 'https://hub.example.org' } }),
      {
        params: Promise.resolve({ id: 'aaaaaaaaaaaaaaaaaaaaaaaa' }),
      }
    );

    expect(res.status).toBe(200);
    expect(mockStopExplorer).toHaveBeenCalledWith('aaaaaaaaaaaaaaaaaaaaaaaa', 'testuser');
  });
});
