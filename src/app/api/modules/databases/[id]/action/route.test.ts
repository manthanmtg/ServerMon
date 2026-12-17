/** @vitest-environment node */
import { vi, it, expect, beforeEach } from 'vitest';
import { POST } from './route';
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  user: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  find: vi.fn(),
  enqueue: vi.fn(),
  revoke: vi.fn(),
}));
vi.mock('@/lib/session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/models/User', () => ({
  default: { findOne: () => ({ select: () => ({ lean: mocks.user }) }) },
}));
vi.mock('@/models/ManagedDatabase', () => ({ default: { findOne: mocks.find } }));
vi.mock('@/lib/databases/service', async (orig) => ({
  ...(await orig<typeof import('@/lib/databases/service')>()),
  listManagedDatabases: mocks.list,
  createManagedDatabase: mocks.create,
}));
vi.mock('@/lib/databases/jobs', async (orig) => ({
  ...(await orig<typeof import('@/lib/databases/jobs')>()),
  enqueue: mocks.enqueue,
}));
vi.mock('@/lib/databases/gateway', () => ({
  listEndpoints: () => [],
  connectedNodes: () => [],
  gatewayEnabled: () => false,
  revokeEndpoint: mocks.revoke,
}));
const id = 'a'.repeat(24);
function req(body?: unknown, query = '') {
  return new Request('http://localhost/api/modules/databases' + query, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id }, auth_time: Date.now() / 1000 });
  mocks.user.mockResolvedValue({ _id: id });
  mocks.list.mockResolvedValue([{ id }]);
  mocks.find.mockResolvedValue({ _id: id });
  mocks.enqueue.mockResolvedValue({ operationId: id });
});
const params = { params: Promise.resolve({ id }) };

it('rejects unauthorized, cross-site and unknown actions', async () => {
  mocks.session.mockResolvedValueOnce(null);
  expect((await POST(req({ action: 'start' }), params)).status).toBe(401);
  const cross = req({ action: 'stop' });
  cross.headers.set('sec-fetch-site', 'cross-site');
  expect((await POST(cross, params)).status).toBe(403);
  expect((await POST(req({ action: 'shell' }), params)).status).toBe(400);
  expect(mocks.enqueue).not.toHaveBeenCalled();
});
it('validates requests before durable dispatch', async () => {
  expect((await POST(req({ action: 'start' }), params)).status).toBe(202);
  expect(mocks.enqueue.mock.calls[0][1]).toEqual({ action: 'start' });
});
it('allows emergency revoke even with an offline node', async () => {
  expect((await POST(req({ action: 'revoke' }, '?nodeId=' + id), params)).status).toBe(200);
  expect(mocks.revoke).toHaveBeenCalledWith(id, id);
});

it('restricts admin actions by scope, denies malformed policy and requires recent authentication', async () => {
  try {
    vi.stubEnv('SERVERMON_DATABASE_ACCESS', JSON.stringify({ [id]: ['view', 'operate'] }));
    expect((await POST(req({ action: 'start' }), params)).status).toBe(202);
    for (const body of [
      { action: 'rotate', password: 'new-test-value' },
      { action: 'dropReader' },
      { action: 'transfer' },
      { action: 'purge', confirm: 'orders' },
      {
        action: 'restore',
        name: 'copy',
        port: 15435,
        password: 'sample-new-pass',
        backupId: '12345678-1234-4aaa-8aaa-123456789012',
      },
      { action: 'revoke' },
    ])
      expect((await POST(req(body), params)).status).toBe(403);
    vi.stubEnv(
      'SERVERMON_DATABASE_ACCESS',
      JSON.stringify({ [id]: ['view', 'publish', 'rotate'] })
    );
    mocks.session.mockResolvedValue({ user: { id }, auth_time: Date.now() / 1000 - 3600 });
    expect((await POST(req({ action: 'dropReader' }), params)).status).toBe(403);
    expect((await POST(req({ action: 'revoke' }), params)).status).toBe(200);
    vi.stubEnv('SERVERMON_DATABASE_ACCESS', '{');
    expect((await POST(req({ action: 'start' }), params)).status).toBe(503);
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllEnvs();
  }
});
