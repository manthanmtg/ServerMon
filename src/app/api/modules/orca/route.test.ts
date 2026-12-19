/** @vitest-environment node */
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { GET, POST } from './route';

const fixture = vi.hoisted(() => ({
  session: vi.fn(),
  admin: vi.fn(),
  revoked: vi.fn(),
  inspect: vi.fn(),
  reserve: vi.fn(),
  pairing: vi.fn(),
  log: vi.fn(),
}));
vi.mock('@/lib/session', () => ({ getSession: fixture.session }));
vi.mock('@/models/User', () => ({ default: { exists: fixture.admin } }));
vi.mock('@/lib/db', () => ({
  default: async () => ({ connection: { collection: () => ({ findOne: fixture.revoked }) } }),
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
function post(action: string, confirmed = false, source = origin) {
  const body = JSON.stringify({ action, confirmed });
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
