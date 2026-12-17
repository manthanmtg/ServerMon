/** @vitest-environment node */
import { vi, it, expect, beforeEach } from 'vitest';
import { PATCH, DELETE } from './route';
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

it('checks active role on updates and retirement', async () => {
  mocks.session.mockResolvedValue(null);
  expect((await PATCH(req({}), params)).status).toBe(401);
  expect((await DELETE(req(), params)).status).toBe(401);
});
it('rejects destructive edits and stale requests', async () => {
  expect((await PATCH(req({ templateId: 'mongo', port: 5555 }), params)).status).toBe(400);
  expect(mocks.enqueue).not.toHaveBeenCalled();
});
it('changes backup policy through the worker', async () => {
  expect((await PATCH(req({ backupHours: 12 }), params)).status).toBe(202);
  expect(mocks.enqueue.mock.calls[0][1]).toEqual({ action: 'configure', backupHours: 12 });
});
it('retires rather than purging storage', async () => {
  expect((await DELETE(req(), params)).status).toBe(202);
  expect(mocks.enqueue.mock.calls[0][1]).toEqual({ action: 'retire' });
});
it('requires recent authentication to retire', async () => {
  mocks.session.mockResolvedValue({ user: { id }, auth_time: 1 });
  expect((await DELETE(req(), params)).status).toBe(403);
  expect(mocks.enqueue).not.toHaveBeenCalled();
});
