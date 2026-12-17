// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { authorizeExplorer, exchange, issueGrant, revokeGrants } from './explorerOrigin';

const { user, owner } = vi.hoisted(() => ({ user: vi.fn(), owner: vi.fn() }));
vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/models/User', () => ({ default: { exists: user } }));
vi.mock('@/models/ManagedDatabase', () => ({ default: { exists: owner } }));
const app = 'https://hub.example.org';
const id = 'c'.repeat(24);
beforeEach(() => {
  vi.stubEnv('SERVERMON_DATABASE_EXPLORER_ORIGIN', 'https://*.tools.example.net');
  vi.stubEnv('SERVERMON_DATABASE_APP_ORIGIN', app);
  user.mockResolvedValue(true);
  owner.mockResolvedValue(true);
});
async function handoff() {
  const { url, ticket } = issueGrant(id, 'actor', new Date().toISOString(), '.tools.example.net');
  const redeem = () =>
    exchange(
      new Request(url, {
        method: 'POST',
        headers: { origin: app },
        body: new URLSearchParams({ ticket }),
      }),
      id
    );
  const response = await redeem();
  const result = response.headers.get('set-cookie')!;
  expect(result).toContain('Secure; HttpOnly; SameSite=Strict; Path=/');
  expect(await response.text()).not.toContain(ticket);
  const cookie = result.split(';')[0];
  return { redeem, request: new Request(url, { headers: { cookie } }), cookie };
}
it('binds one-time handoff to host and instance, checks current admin and explorer generation', async () => {
  const { redeem, request, cookie } = await handoff();
  await expect(redeem()).rejects.toThrow();
  expect((await authorizeExplorer(request, id)).actor).toBe('actor');
  await expect(authorizeExplorer(new Request(app, { headers: { cookie } }), id)).rejects.toThrow();
  await expect(authorizeExplorer(request, 'other')).rejects.toThrow();
  await expect(
    authorizeExplorer(
      new Request(request, { headers: { cookie, origin: app }, method: 'POST' }),
      id
    )
  ).rejects.toThrow();
  user.mockResolvedValueOnce(false);
  await expect(authorizeExplorer(request, id)).rejects.toThrow(/administrator/);
  owner.mockResolvedValueOnce(false);
  await expect(authorizeExplorer(request, id)).rejects.toThrow(/closed/);
  revokeGrants(id);
  await expect(authorizeExplorer(request, id)).rejects.toThrow();
});
it('rejects ServerMon sessions and unconfigured hosts', async () => {
  await expect(
    authorizeExplorer(new Request(app, { headers: { cookie: 'session=servermon' } }), id)
  ).rejects.toThrow();
  const { request } = await handoff();
  vi.stubEnv('SERVERMON_DATABASE_EXPLORER_ORIGIN', undefined);
  await expect(authorizeExplorer(request, id)).rejects.toThrow();
});
