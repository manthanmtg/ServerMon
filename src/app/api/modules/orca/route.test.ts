/** @vitest-environment node */
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { GET, POST } from './route';

const fixture = vi.hoisted(() => ({
  session: vi.fn(),
  registered: vi.fn(),
  accounts: vi.fn(),
  saved: vi.fn(),
  ensure: vi.fn(),
  after: vi.fn(),
  admin: vi.fn(),
  revoked: vi.fn(),
  inspect: vi.fn(),
  reserve: vi.fn(),
  pairing: vi.fn(),
  log: vi.fn(),
}));
vi.mock('next/server', () => ({ after: fixture.after }));
vi.mock('@/lib/orca/host', () => ({
  hostOptions: fixture.accounts,
  fleetOrigin: async () => 'https://hub.example.org',
}));
vi.mock('@/lib/orca/connection', () => ({
  ensureGateway: fixture.ensure,
  challenge: () => ({ nonce: 'test' }),
}));
vi.mock('@/lib/session', () => ({ getSession: fixture.session }));
vi.mock('@/models/User', () => ({ default: { exists: fixture.admin } }));
vi.mock('@/lib/db', () => ({
  default: async () => ({
    connection: {
      collection: (name: string) =>
        name === 'orcaSetup'
          ? { findOne: fixture.saved, insertOne: fixture.registered }
          : { findOne: fixture.revoked },
    },
  }),
}));
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ warn: fixture.log, info: fixture.log }) }));
vi.mock('@/lib/orca/jobs', () => ({
  actions: ['install', 'stop', 'restart', 'start'],
  reserve: fixture.reserve,
  history: async () => [],
}));
vi.mock('@/lib/orca/runtime', () => ({
  inspect: fixture.inspect,
  pairing: fixture.pairing,
  OrcaError: class extends Error {},
}));
const owner = '1'.repeat(24);
const user = { id: owner, role: 'admin' };
const session = {
  user,
  sid: randomUUID(),
  exp: Date.now() / 1000 + 3600,
  auth_time: Date.now() / 1000,
};
const origin = 'https://app.example.org';
const url = origin + '/api/modules/orca';
const get = () => GET(new Request(url, { headers: { host: 'app.example.org' } }));
function post(
  action: string,
  confirmed = false,
  source = origin,
  extra: Record<string, unknown> = {}
) {
  const body = JSON.stringify({ action, confirmed, ...extra });
  return POST(
    new Request(url, {
      method: 'POST',
      body,
      headers: {
        host: 'app.example.org',
        origin: source,
        'content-type': 'application/json',
        'content-length': String(body.length),
      },
    })
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  for (const [name, value] of Object.entries({
    SERVERMON_ORIGIN: origin,
    NEXT_PUBLIC_SERVERMON_ORCA: '1',
    JWT_SECRET: 'x'.repeat(32),
    ORCA_OWNER_ID: owner,
    ORCA_USER: 'fixture',
    ORCA_ORIGIN: 'https://orca.example.org',
    ORCA_MODE: 'external',
  }))
    vi.stubEnv(name, value);
  fixture.session.mockResolvedValue(session);
  fixture.admin.mockResolvedValue(true);
  fixture.revoked.mockResolvedValue(null);
  fixture.inspect.mockResolvedValue({ status: 'ready' });
});
describe('Orca owner gate', () => {
  it('denies unauthenticated callers and any user except the live approved admin', async () => {
    fixture.session.mockResolvedValueOnce(null);
    expect((await get()).status).toEqual(401);
    for (const invalid of [
      { user: { ...user, role: 'user' } },
      { user: { ...user, id: '2'.repeat(24) } },
      { exp: 1 },
      { sid: undefined },
    ]) {
      fixture.session.mockResolvedValueOnce({ ...session, ...invalid });
      expect((await get()).status).toEqual(403);
    }
    fixture.admin.mockResolvedValueOnce(false);
    expect((await get()).status).toBe(403);
    fixture.revoked.mockResolvedValueOnce({});
    expect((await get()).status).toBe(403);
    expect(fixture.inspect).not.toHaveBeenCalled();
    expect((await get()).status).toBe(200);
  });
  it('prevents cross-origin, unconfirmed, and external operations', async () => {
    expect((await post('pair', true, 'https://orca.example.org')).status).toBe(403);
    expect((await post('pair')).status).toBe(400);
    expect((await post('stop', true)).status).toBe(403);
    expect((await post('install', true)).status).toBe(403);
    expect((await post('shell', true)).status).toBe(400);
    expect(fixture.reserve).not.toHaveBeenCalled();
    expect(fixture.pairing).not.toHaveBeenCalled();
  });
  it('never exposes CLI stderr in the pairing response or logs', async () => {
    fixture.pairing.mockRejectedValueOnce(new Error('orca://pair?code=sensitive'));
    const response = await post('pair', true);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('sensitive');
    expect(JSON.stringify(fixture.log.mock.calls)).not.toContain('sensitive');
  });
  it('surfaces lease conflicts', async () => {
    vi.stubEnv('ORCA_MODE', 'managed');
    fixture.reserve.mockResolvedValueOnce(undefined);
    expect((await post('restart', true)).status).toBe(409);
  });
});

describe('guided installation', () => {
  const input = { user: 'developer', boot: true };
  beforeEach(() => {
    for (const key of [
      'NEXT_PUBLIC_SERVERMON_ORCA',
      'ORCA_USER',
      'ORCA_OWNER_ID',
      'ORCA_MODE',
      'ORCA_ORIGIN',
    ])
      vi.stubEnv(key, undefined);
    vi.stubEnv('MONGO_URI', 'mongodb://localhost/test');
    fixture.accounts.mockResolvedValue({ users: ['developer'] });
    fixture.ensure.mockResolvedValue(undefined);
    fixture.saved.mockResolvedValue(null);
    fixture.reserve.mockResolvedValue({ id: 'job' });
  });
  it('derives the origins, requires confirmation and rejects arbitrary host parameters', async () => {
    expect(await (await get()).json()).toMatchObject({
      setup: {
        users: ['developer'],
        client: 'https://app-orca.example.org',
        hub: 'https://hub.example.org/orca/fleet?server=app.example.org',
      },
    });
    expect((await post('setup', false, origin, input)).status).toBe(400);
    expect((await post('setup', true, origin, { ...input, owner })).status).toBe(400);
    expect((await post('setup', true, origin, { ...input, user: 'someone' })).status).toBe(403);
    expect((await post('setup', true, 'https://other.example.org', input)).status).toBe(403);
    expect(fixture.registered).not.toHaveBeenCalled();
    expect((await post('setup', true, origin, input)).status).toBe(202);
    expect(fixture.registered).toHaveBeenCalledWith({
      _id: 'local',
      owner,
      user: input.user,
      host: 'app.example.org',
    });
    expect(fixture.reserve).toHaveBeenCalledWith(
      expect.objectContaining({ guided: true, owner, gateway: 8919, port: 6768 }),
      'install',
      true
    );
    expect(fixture.after).toHaveBeenCalledTimes(1);
  });
  it('requires both host approval and explicit root confirmation before creating a workspace', async () => {
    const request = { user: 'root', boot: true, rootConfirmed: true };
    expect((await post('setup', true, origin, request)).status).toBe(403);
    fixture.accounts.mockResolvedValue({ users: ['developer', 'root'] });
    expect((await post('setup', true, origin, { user: 'root', boot: true })).status).toBe(400);
    expect((await post('setup', false, origin, request)).status).toBe(400);
    expect(fixture.registered).not.toHaveBeenCalled();
    expect((await post('setup', true, origin, request)).status).toBe(202);
    expect(fixture.registered).toHaveBeenCalledWith({
      _id: 'local',
      owner,
      user: 'root',
      host: 'app.example.org',
    });
    expect(fixture.reserve).toHaveBeenCalledWith(
      expect.objectContaining({ user: 'root', mode: 'managed', guided: true, owner }),
      'install',
      true
    );
    fixture.saved.mockResolvedValue({ host: 'app.example.org', user: 'root', owner });
    expect((await get()).status).toBe(200);
    fixture.saved.mockResolvedValue({ host: 'app.example.org', user: 'developer', owner });
    expect((await post('setup', true, origin, request)).status).toBe(409);
  });
  it('fails closed for partial manual configs, disabled setups, and concurrent owners', async () => {
    vi.stubEnv('ORCA_PORT', '6769');
    expect((await get()).status).toBe(404);
    vi.stubEnv('ORCA_PORT', undefined);
    vi.stubEnv('SERVERMON_ORCA_DISABLED', '1');
    expect((await get()).status).toBe(404);
    vi.stubEnv('SERVERMON_ORCA_DISABLED', undefined);
    fixture.registered.mockRejectedValueOnce({ code: 11000 });
    expect((await post('setup', true, origin, input)).status).toBe(409);
    expect(fixture.reserve).not.toHaveBeenCalled();
  });
  it('restores the owner and allows same-account retries only', async () => {
    fixture.saved.mockResolvedValue({ host: 'app.example.org', user: input.user, owner });
    expect(await (await get()).json()).toMatchObject({ guided: true, gateway: { nonce: 'test' } });
    expect((await post('setup', true, origin, { ...input, user: 'someone' })).status).toBe(409);
    expect((await post('setup', true, origin, input)).status).toBe(202);
    expect(fixture.registered).not.toHaveBeenCalled();
    fixture.session.mockResolvedValueOnce({ ...session, user: { ...user, id: '2'.repeat(24) } });
    expect((await get()).status).toBe(403);
  });
});
