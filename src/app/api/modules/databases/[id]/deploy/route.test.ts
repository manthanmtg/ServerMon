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

it('rejects unauthenticated deployment', async () => {
  mocks.session.mockResolvedValueOnce(null);
  expect((await POST(req(), params)).status).toBe(401);
});
it('does not acknowledge unknown or failed jobs', async () => {
  mocks.find.mockResolvedValueOnce(null);
  expect((await POST(req(), params)).status).toBe(404);
  mocks.enqueue.mockRejectedValueOnce(new Error('sensitive detail'));
  const res = await POST(req(), params);
  expect(res.status).toBe(503);
  expect(await res.text()).not.toContain('sensitive detail');
});
it('returns durable operation ID after acceptance', async () => {
  const res = await POST(req(), params);
  expect(res.status).toBe(202);
  expect(await res.json()).toEqual({ operationId: id });
});
