// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  authorizeExplorer,
  exchange,
  issueGrant,
  revokeGrants,
  validateExplorerStart,
} from './explorerOrigin';

const { user, owner } = vi.hoisted(() => ({ user: vi.fn(), owner: vi.fn() }));
vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/models/User', () => ({ default: { exists: user } }));
vi.mock('@/models/ManagedDatabase', () => ({ default: { exists: owner } }));
const app = 'https://hub.example.org';
const suffix = '.tools.example.net';
const id = 'c'.repeat(24);
const otherId = 'd'.repeat(24);
const grantStore = () =>
  (globalThis as typeof globalThis & { databaseExplorerGrants?: Map<string, unknown> })
    .databaseExplorerGrants;
beforeEach(() => {
  grantStore()?.clear();
  vi.stubEnv('SERVERMON_DATABASE_EXPLORER_ORIGIN', 'https://*.tools.example.net');
  vi.stubEnv('SERVERMON_DATABASE_APP_ORIGIN', app);
  user.mockResolvedValue(true);
  owner.mockResolvedValue(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  grantStore()?.clear();
});
function startRequest(targetId = id, overrides: { host?: string; origin?: string } = {}) {
  const headers = new Headers();
  if (overrides.host !== undefined) headers.set('host', overrides.host);
  else headers.set('host', 'hub.example.org');
  if (overrides.origin !== undefined) headers.set('origin', overrides.origin);
  else headers.set('origin', app);
  return new Request(`${app}/api/modules/databases/${targetId}/explore`, {
    method: 'POST',
    headers,
  });
}
function exchangeRequest(
  url: string,
  body: string | URLSearchParams,
  headers: Record<string, string> = {}
) {
  return new Request(url, {
    method: 'POST',
    headers: {
      origin: app,
      'content-type': 'application/x-www-form-urlencoded',
      ...headers,
    },
    body,
  });
}
async function handoff(targetId = id, actor = 'actor') {
  const { url, ticket } = issueGrant(targetId, actor, new Date().toISOString(), suffix);
  const redeem = () =>
    exchange(
      new Request(url, {
        method: 'POST',
        headers: { origin: app },
        body: new URLSearchParams({ ticket }),
      }),
      targetId
    );
  const response = await redeem();
  const result = response.headers.get('set-cookie')!;
  expect(result).toContain('Secure; HttpOnly; SameSite=Strict; Path=/');
  expect(await response.text()).not.toContain(ticket);
  const cookie = result.split(';')[0];
  return { redeem, url, request: new Request(url, { headers: { cookie } }), cookie };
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
it('validates Explorer start configuration, origin, host, and database id', () => {
  expect(validateExplorerStart(startRequest(), id)).toEqual({
    app,
    hub: 'hub.example.org',
    suffix,
  });
  expect(() => validateExplorerStart(startRequest(), 'not-an-object-id')).toThrowError(
    expect.objectContaining({ status: 400, message: 'Invalid database' })
  );
  expect(() =>
    validateExplorerStart(startRequest(id, { origin: 'https://evil.example' }), id)
  ).toThrowError(expect.objectContaining({ status: 403, message: 'Invalid Explorer origin' }));
  expect(() =>
    validateExplorerStart(startRequest(id, { host: 'other.example.org' }), id)
  ).toThrowError(expect.objectContaining({ status: 403, message: 'Invalid Explorer origin' }));
  vi.stubEnv('SERVERMON_DATABASE_EXPLORER_ORIGIN', undefined);
  expect(() => validateExplorerStart(startRequest(), id)).toThrowError(
    expect.objectContaining({ status: 503 })
  );
});
it('enforces the 256 active grant limit after pruning expired grants', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-25T00:00:00Z'));
  issueGrant(id, 'actor', new Date().toISOString(), suffix);
  vi.advanceTimersByTime(31_000);
  for (let i = 0; i < 256; i++) {
    issueGrant(id, 'actor', new Date().toISOString(), suffix);
  }
  expect(() => validateExplorerStart(startRequest(), id)).toThrowError(
    expect.objectContaining({ status: 429, message: 'Explorer session limit reached' })
  );
  vi.advanceTimersByTime(31_000);
  expect(() => validateExplorerStart(startRequest(), id)).not.toThrow();
  expect(grantStore()?.size).toBe(0);
});
it('requires startedAt when issuing an Explorer grant', () => {
  expect(() => issueGrant(id, 'actor', undefined, suffix)).toThrowError(
    expect.objectContaining({ status: 503, message: 'Explorer generation unavailable' })
  );
  const first = issueGrant(id, 'actor', new Date().toISOString(), suffix);
  const second = issueGrant(id, 'actor', new Date().toISOString(), suffix);
  expect(first.ticket).toMatch(/^[a-f0-9]{64}$/);
  expect(first.ticket).not.toBe(second.ticket);
  expect(new URL(first.url).host).toMatch(/^[a-f0-9]{32}\.tools\.example\.net$/);
});
it('returns hardened handoff response headers and accepts cross-site sec-fetch-site', async () => {
  const { url, ticket } = issueGrant(id, 'actor', new Date().toISOString(), suffix);
  const response = await exchange(
    exchangeRequest(url, `ticket=${ticket}`, {
      'sec-fetch-site': 'cross-site',
      'content-length': '71',
      'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
    }),
    id
  );
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(response.headers.get('content-security-policy')).toBe(
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
  );
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(await response.text()).toContain(`/api/modules/databases/${id}/explore/proxy`);
});
it('rejects handoff with invalid origin or non-cross-site sec-fetch-site', async () => {
  const { url, ticket } = issueGrant(id, 'actor', new Date().toISOString(), suffix);
  await expect(
    exchange(exchangeRequest(url, `ticket=${ticket}`, { origin: 'https://evil.example' }), id)
  ).rejects.toMatchObject({ status: 403, message: 'Invalid handoff origin' });
  await expect(
    exchange(exchangeRequest(url, `ticket=${ticket}`, { 'sec-fetch-site': 'same-site' }), id)
  ).rejects.toMatchObject({ status: 403, message: 'Invalid handoff origin' });
});
it('rejects malformed handoff content-type, content-length, and ticket body', async () => {
  const { url, ticket } = issueGrant(id, 'actor', new Date().toISOString(), suffix);
  await expect(
    exchange(exchangeRequest(url, `ticket=${ticket}`, { 'content-type': 'application/json' }), id)
  ).rejects.toMatchObject({ status: 400, message: 'Invalid handoff' });
  await expect(
    exchange(exchangeRequest(url, `ticket=${ticket}`, { 'content-length': '72' }), id)
  ).rejects.toMatchObject({ status: 400, message: 'Invalid handoff' });
  await expect(exchange(exchangeRequest(url, `ticket=${ticket}x`), id)).rejects.toMatchObject({
    status: 400,
    message: 'Invalid handoff',
  });
  await expect(
    exchange(exchangeRequest(url, 'ticket=' + 'Z'.repeat(64)), id)
  ).rejects.toMatchObject({ status: 400, message: 'Invalid handoff' });
});
it('expires unredeemed handoff tickets after 30 seconds', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-25T00:00:00Z'));
  const { url, ticket } = issueGrant(id, 'actor', new Date().toISOString(), suffix);
  vi.advanceTimersByTime(30_000);
  await expect(exchange(exchangeRequest(url, `ticket=${ticket}`), id)).rejects.toMatchObject({
    status: 403,
    message: 'Explorer access expired. Reopen from ServerMon.',
  });
});
it('consumes the one-time ticket even when live admin verification fails', async () => {
  const { url, ticket } = issueGrant(id, 'actor', new Date().toISOString(), suffix);
  user.mockResolvedValueOnce(false);
  await expect(exchange(exchangeRequest(url, `ticket=${ticket}`), id)).rejects.toMatchObject({
    status: 403,
    message: 'Active administrator required',
  });
  await expect(exchange(exchangeRequest(url, `ticket=${ticket}`), id)).rejects.toMatchObject({
    status: 403,
    message: 'Explorer access expired. Reopen from ServerMon.',
  });
});
it('rejects cross-origin sec-fetch-site and service worker requests', async () => {
  const { url, cookie } = await handoff();
  await expect(
    authorizeExplorer(new Request(url, { headers: { cookie, 'sec-fetch-site': 'cross-site' } }), id)
  ).rejects.toMatchObject({ status: 403, message: 'Cross-origin request denied' });
  await expect(
    authorizeExplorer(
      new Request(url, { headers: { cookie, 'sec-fetch-dest': 'serviceworker' } }),
      id
    )
  ).rejects.toMatchObject({ status: 403, message: 'Service workers disabled' });
  await expect(
    authorizeExplorer(new Request(url, { headers: { cookie, 'service-worker': 'script' } }), id)
  ).rejects.toMatchObject({ status: 403, message: 'Service workers disabled' });
  expect(
    (
      await authorizeExplorer(
        new Request(url, { headers: { cookie, 'sec-fetch-site': 'same-origin' } }),
        id
      )
    ).actor
  ).toBe('actor');
  expect(
    (
      await authorizeExplorer(
        new Request(url, { headers: { cookie, 'sec-fetch-site': 'none' } }),
        id
      )
    ).actor
  ).toBe('actor');
});
it('enforces exact isolated origin on mutations and rejects mismatched GET origins', async () => {
  const { url, cookie } = await handoff();
  const isolatedOrigin = new URL(url).origin;
  await expect(
    authorizeExplorer(new Request(url, { method: 'POST', headers: { cookie } }), id)
  ).rejects.toMatchObject({ status: 403, message: 'Invalid Explorer origin' });
  await expect(
    authorizeExplorer(new Request(url, { headers: { cookie, origin: app } }), id)
  ).rejects.toMatchObject({ status: 403, message: 'Invalid Explorer origin' });
  expect(
    (
      await authorizeExplorer(
        new Request(url, { method: 'POST', headers: { cookie, origin: isolatedOrigin } }),
        id
      )
    ).actor
  ).toBe('actor');
});
it('expires active Explorer sessions after 1800 seconds and revokes only the target id', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-25T00:00:00Z'));
  const first = await handoff(id, 'actor-a');
  const second = await handoff(otherId, 'actor-b');
  revokeGrants(id);
  await expect(authorizeExplorer(first.request, id)).rejects.toMatchObject({ status: 403 });
  expect((await authorizeExplorer(second.request, otherId)).actor).toBe('actor-b');
  vi.advanceTimersByTime(1_800_000);
  await expect(authorizeExplorer(second.request, otherId)).rejects.toMatchObject({ status: 403 });
});
