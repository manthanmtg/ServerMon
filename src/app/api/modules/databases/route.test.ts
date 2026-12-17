/** @vitest-environment node */
import { vi, it, expect, beforeEach } from 'vitest';
import { POST as portCheck } from './port/route';
import { POST as action } from './[id]/action/route';
import { GET, POST } from './route';
const mocks = vi.hoisted(() => ({
  schedule: vi.fn(),
  preflight: vi.fn(),
  session: vi.fn(),
  user: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  reserved: vi.fn(),
  find: vi.fn(),
  enqueue: vi.fn(),
  checkGatewayPort: vi.fn(),
  gatewayEnabled: vi.fn(() => false),
  publish: vi.fn(),
  revoke: vi.fn(),
}));
vi.mock('@/lib/databases/setup', async (orig) => ({
  ...(await orig<typeof import('@/lib/databases/setup')>()),
  setupStatuses: async () => new Map(),
  scheduleSetup: mocks.schedule,
}));
vi.mock('@/lib/databases/backup', async (orig) => ({
  ...(await orig<typeof import('@/lib/databases/backup')>()),
  checkBackupStorage: async () => {},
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
  preflightEndpoint: mocks.preflight,
  listEndpoints: () => [],
  connectedNodes: () => [],
  checkGatewayPort: mocks.checkGatewayPort,
  gatewayEnabled: mocks.gatewayEnabled,
  publishEndpoint: mocks.publish,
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
  mocks.gatewayEnabled.mockReturnValue(false);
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

const act = (body: unknown) => action(req(body), { params: Promise.resolve({ id }) });
it('limits gateway probes to publishers and checks the hub with the actual local backend excluded', async () => {
  const probe = { action: 'gateway-port', port: 15432 };
  vi.stubEnv('SERVERMON_DATABASE_ACCESS', JSON.stringify({ [id]: ['view', 'operate'] }));
  try {
    expect((await act(probe)).status).toBe(403);
  } finally {
    vi.unstubAllEnvs();
  }
  expect((await act({ ...probe, port: 1023 })).status).toBe(400);
  expect((await act(probe)).status).toBe(503);
  expect(mocks.checkGatewayPort).not.toHaveBeenCalled();
  mocks.gatewayEnabled.mockReturnValue(true);
  mocks.find.mockResolvedValue({ ...create, _id: id });
  mocks.checkGatewayPort.mockResolvedValue({ port: 15432, available: true });
  expect(await (await act(probe)).json()).toEqual({ port: 15432, available: true });
  expect(mocks.checkGatewayPort).toHaveBeenCalledWith('postgres', 15432, 5432);
  expect(mocks.publish).not.toHaveBeenCalled();
});
it('accepts only an explicit allow-all choice without additional networks and requires a recent login', async () => {
  const publish = { action: 'publish', host: 'orders.example.org', cidrs: [] };
  mocks.gatewayEnabled.mockReturnValue(true);
  mocks.find.mockResolvedValue({ ...create, _id: id });
  mocks.publish.mockResolvedValue({ allowAll: true });
  for (const fields of [
    {},
    { allowAll: 'true' },
    { allowAll: false },
    { allowAll: true, cidrs: ['192.0.2.1/32'] },
  ]) {
    expect((await act({ ...publish, ...fields })).status).toBe(400);
  }
  mocks.session.mockResolvedValueOnce({ user: { id } }).mockResolvedValueOnce({ user: { id } });
  expect((await act({ ...publish, allowAll: true })).status).toBe(403);
  expect(mocks.publish).not.toHaveBeenCalled();
  expect((await act({ ...publish, allowAll: true })).status).toBe(200);
  expect(mocks.publish).toHaveBeenCalledWith(
    expect.objectContaining({ allowAll: true, cidrs: [], tlsMode: 'letsencrypt' }),
    5432
  );
});

it('validates DNS, access and the hub port before a public creation and queues no credentials', async () => {
  const endpoint = { manageFirewall: true, cidrs: ['192.0.2.1/32'], port: 15432 };
  const body = { ...create, publicHost: 'orders.example.com', endpoint };
  expect((await POST(req(body))).status).toBe(503);
  mocks.gatewayEnabled.mockReturnValue(true);
  expect((await POST(req({ ...create, endpoint }))).status).toBe(400);
  expect((await POST(req({ ...body, endpoint: { ...endpoint, allowAll: true } }))).status).toBe(
    400
  );
  mocks.session.mockResolvedValueOnce({ user: { id } }).mockResolvedValueOnce({ user: { id } });
  expect((await POST(req(body))).status).toBe(403);
  expect(mocks.create).not.toHaveBeenCalled();
  mocks.create.mockResolvedValueOnce({ id });
  expect((await POST(req(body))).status).toBe(201);
  expect(mocks.preflight).toHaveBeenCalledWith(
    expect.objectContaining({ ...endpoint, host: body.publicHost, engine: 'postgres' }),
    5432
  );
  expect(mocks.schedule).toHaveBeenCalledWith(
    expect.objectContaining({
      nodeId: 'hub',
      id,
      endpoint: { ...endpoint, tlsMode: 'letsencrypt' },
    })
  );
  expect(JSON.stringify(mocks.schedule.mock.calls)).not.toContain(create.password);
  expect(mocks.create.mock.calls[0][0]).not.toHaveProperty('endpoint');
});
it('excludes the draft binding from hub port suggestions before an instance exists', async () => {
  mocks.gatewayEnabled.mockReturnValue(true);
  mocks.checkGatewayPort.mockResolvedValueOnce({ port: 15432, available: true });
  expect(
    (await portCheck(req({ action: 'gateway-port', templateId: 'postgres', hostPort: 5432 })))
      .status
  ).toBe(200);
  expect(mocks.checkGatewayPort).toHaveBeenCalledWith('postgres', undefined, 5432);
});
