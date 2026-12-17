/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, PATCH, POST } from './route';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  adminExists: vi.fn(),
  list: vi.fn(),
  issue: vi.fn(),
  change: vi.fn(),
}));
vi.mock('@/lib/session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/models/User', () => ({ default: { exists: mocks.adminExists } }));
vi.mock('@/lib/cli/token-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/cli/token-store')>()),
  listManagedCliTokens: mocks.list,
  createManagedCliToken: mocks.issue,
  changeManagedCliToken: mocks.change,
}));

const principal = { id: '123456789012345678901234', auth_time: Math.floor(Date.now() / 1000) };
const admin = {
  auth_time: principal.auth_time,
  user: { id: '123456789012345678901234', role: 'admin' },
};
const request = (method: string, json?: object, headers: Record<string, string> = {}) =>
  new Request('https://servermon.example/api/settings/cli-tokens', {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: json && JSON.stringify(json),
  });

describe('CLI token settings', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.session.mockResolvedValue(admin);
    mocks.adminExists.mockReturnValue({ read: vi.fn().mockResolvedValue({ _id: admin.user.id }) });
    mocks.list.mockResolvedValue([]);
  });

  it('requires a live administrator browser session and rejects bearer and cross-site requests', async () => {
    mocks.session.mockResolvedValueOnce(null);
    expect((await GET(request('GET'))).status).toBe(401);
    mocks.session.mockResolvedValueOnce({ user: { ...admin.user, role: 'user' } });
    expect((await GET(request('GET'))).status).toBe(403);
    mocks.adminExists.mockReturnValueOnce({ read: vi.fn().mockResolvedValue(null) });
    expect((await GET(request('GET'))).status).toBe(403);
    expect((await GET(request('GET', undefined, { authorization: 'Bearer test' }))).status).toBe(
      401
    );
    expect((await POST(request('POST', {}, { 'sec-fetch-site': 'same-site' }))).status).toBe(403);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.issue).not.toHaveBeenCalled();
  });

  it('lists metadata and returns the plaintext only in the creation response', async () => {
    const metadata = { id: 'deploy', name: 'Deploy', status: 'active' };
    mocks.list.mockResolvedValue([metadata]);
    mocks.issue.mockResolvedValue({ metadata, token: 'one-time' });
    const create = await POST(request('POST', { name: 'Deploy', lifetimeDays: 30 }));
    expect(create.status).toBe(201);
    expect(create.headers.get('cache-control')).toBe('private, no-store');
    expect(await create.json()).toEqual({ metadata, token: 'one-time' });
    const list = await GET(request('GET'));
    expect(await list.json()).toMatchObject({ tokens: [metadata] });
    expect(mocks.issue).toHaveBeenCalledWith({ name: 'Deploy', lifetimeDays: 30 }, principal);
  });

  it('validates changes and returns a conflict for stale entries', async () => {
    const id = 'deploy';
    const revision = '17a99de1-3140-4178-8ab7-3f29ea30a631';
    expect((await PATCH(request('PATCH', { action: 'rotate', id }))).status).toBe(400);
    mocks.change.mockResolvedValueOnce(null);
    expect((await PATCH(request('PATCH', { action: 'revoke', id, revision }))).status).toBe(409);
    expect(mocks.change).toHaveBeenCalledWith({ action: 'revoke', id, revision }, principal);
  });

  it('accepts independent grants and rejects invalid permission sets', async () => {
    const draft = { name: 'Automation', lifetimeDays: 30 };
    const permissions = ['read', 'write', 'execute'];
    mocks.issue.mockResolvedValue({});
    expect((await POST(request('POST', { ...draft, permissions }))).status).toBe(201);
    expect(mocks.issue).toHaveBeenCalledWith({ ...draft, permissions }, principal);
    expect((await POST(request('POST', { ...draft, permissions: ['execute'] }))).status).toBe(201);
    expect((await POST(request('POST', { ...draft, permissions: [] }))).status).toBe(400);
    expect(
      (await POST(request('POST', { ...draft, permissions: ['write', 'write'] }))).status
    ).toBe(400);
    expect((await POST(request('POST', { ...draft, permissions: ['owner'] }))).status).toBe(400);
    expect(
      (await POST(request('POST', { ...draft, permissions: ['write'], scriptRunnerRead: true })))
        .status
    ).toBe(400);
    expect(mocks.issue).toHaveBeenCalledTimes(2);
  });
});
