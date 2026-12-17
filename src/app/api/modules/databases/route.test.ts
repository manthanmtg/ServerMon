/** @vitest-environment node */
import { vi, it, expect, beforeEach } from 'vitest';
import { POST as portCheck } from './port/route';
import { GET, POST } from './route';
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  user: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  reserved: vi.fn(),
  find: vi.fn(),
  enqueue: vi.fn(),
  revoke: vi.fn(),
}));
vi.mock('@/lib/session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/models/User', () => ({
  default: { findOne: () => ({ select: () => ({ lean: mocks.user }) }) },
}));
vi.mock('@/models/ManagedDatabase', () => ({
  default: { findOne: mocks.find, exists: mocks.reserved },
}));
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
const create = {
  name: 'orders',
  templateId: 'postgres',
  version: '17',
  port: 5432,
  username: 'orders',
  databaseName: 'orders',
  password: 'demo-password-321',
};

it('rejects signed-out and disabled administrators', async () => {
  mocks.session.mockResolvedValueOnce(null);
  expect((await GET(req())).status).toBe(401);
  mocks.user.mockResolvedValueOnce(null);
  expect((await GET(req())).status).toBe(403);
});
it('requires an active live role and lists local databases', async () => {
  const res = await GET(req());
  expect(res.status).toBe(200);
  expect((await res.json()).databases[0].id).toEqual(id);
  expect(mocks.list).toHaveBeenCalledWith('local');
});
it('rejects direct public deployment or missing fields', async () => {
  for (const fields of [{ name: 'test' }, { ...create, publicRoute: true }])
    expect((await POST(req(fields))).status).toBe(400);
  expect(mocks.create).not.toHaveBeenCalled();
});
it('creates private TLS drafts on the current host', async () => {
  expect((await POST(req(create))).status).toBe(201);
  expect(mocks.create).toHaveBeenCalledWith(
    expect.objectContaining({ sslMode: 'require', publicRoute: false }),
    'local',
    id
  );
});
it('never falls back to local creation when a node is offline', async () => {
  const res = await POST(req(create, '?nodeId=' + id));
  expect(res.status).toBe(503);
  expect(mocks.create).not.toHaveBeenCalled();
});

it('checks a real local port and rejects an existing reservation', async () => {
  const response = await portCheck(req({}));
  expect(response.status).toBe(200);
  const { port, available } = await response.json();
  expect(available).toBe(true);
  expect(port).toBeGreaterThan(1023);
  mocks.reserved.mockResolvedValueOnce({ _id: id });
  expect(await (await portCheck(req({ port }))).json()).toMatchObject({ port, available: false });
  expect(mocks.reserved).toHaveBeenLastCalledWith({ port });
});
it('requires access, validates port input and refuses offline Fleet checks', async () => {
  mocks.session.mockResolvedValueOnce(null);
  expect((await portCheck(req({}))).status).toBe(401);
  for (const port of [0, -1, 65536, '5432', 1.5, null])
    expect((await portCheck(req({ port }))).status).toBe(400);
  expect((await portCheck(req({ host: 'example.org' }))).status).toBe(400);
  expect((await portCheck(req({}, '?nodeId=' + id))).status).toBe(503);
  expect(mocks.reserved).not.toHaveBeenCalled();
});
