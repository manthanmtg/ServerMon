import { requireDatabaseAccess } from './access';
import { randomBytes } from 'node:crypto';
import connectDB from '@/lib/db';
import User from '@/models/User';
import ManagedDatabase from '@/models/ManagedDatabase';
import { requireState } from './runtime';
import { explorerOrigins, isolatedHost } from './explorerOriginHost';

const cookie = '__Host-sm-explorer';
const ttl = 1800;
const random = () => randomBytes(32).toString('hex');
interface Grant {
  host: string;
  actor: string;
  id: string;
  startedAt: string;
  expires: number;
  active: boolean;
  cookies: Map<string, string>;
}
// Per-worker state intentionally expires on restart. Never persist a grant or
// send its cookie to the upstream HTTP service.
const state = globalThis as typeof globalThis & { databaseExplorerGrants?: Map<string, Grant> };
const grants = (state.databaseExplorerGrants ??= new Map<string, Grant>());
const host = (req: Request) => req.headers.get('host')?.toLowerCase() ?? new URL(req.url).host;

export function validateExplorerStart(request: Request, id: string) {
  const origins = explorerOrigins();
  requireState(origins, 'Configure a separate HTTPS Explorer origin before starting Explorer', 503);
  requireState(
    origins.hub === host(request) && request.headers.get('origin') === origins.app,
    'Invalid Explorer origin',
    403
  );
  requireState(/^[a-f0-9]{24}$/.test(id), 'Invalid database', 400);
  for (const [key, value] of grants) if (value.expires <= Date.now()) grants.delete(key);
  requireState(grants.size < 256, 'Explorer session limit reached', 429);
  return origins;
}
export function issueGrant(
  id: string,
  actor: string,
  startedAt: string | undefined,
  suffix: string
) {
  requireState(startedAt, 'Explorer generation unavailable', 503);
  const ticket = random();
  const domain = random().slice(0, 32) + suffix;
  grants.set(ticket, {
    host: domain,
    actor,
    id,
    startedAt,
    active: false,
    expires: Date.now() + 30000,
    cookies: new Map(),
  });
  return {
    ticket,
    url: 'https://' + domain + '/api/modules/databases/' + id + '/explore/exchange',
  };
}
export function revokeGrants(id: string) {
  for (const [key, value] of grants) if (value.id === id) grants.delete(key);
}
async function live(grant: Grant) {
  requireDatabaseAccess(grant.actor, 'explore');
  await connectDB();
  const actor = await User.exists({ _id: grant.actor, isActive: true, role: 'admin' });
  requireState(actor, 'Active administrator required', 403);
  const owner = await ManagedDatabase.exists({
    _id: grant.id,
    owner: 'local',
    explorerOwner: grant.actor,
    explorerStatus: 'running',
    explorerStartedAt: new Date(grant.startedAt),
    retiredAt: { $exists: false },
  });
  requireState(owner, 'Explorer closed', 403);
}
function lookup(request: Request, id: string, key: string, active: boolean) {
  const value = grants.get(key);
  requireState(
    value &&
      isolatedHost(host(request)) &&
      value.host === host(request) &&
      value.id === id &&
      value.active === active &&
      value.expires > Date.now(),
    'Explorer access expired. Reopen from ServerMon.',
    403
  );
  return value;
}

export async function exchange(request: Request, id: string) {
  const origins = explorerOrigins();
  requireState(
    origins &&
      request.headers.get('origin') === origins.app &&
      (!request.headers.has('sec-fetch-site') ||
        request.headers.get('sec-fetch-site') === 'cross-site'),
    'Invalid handoff origin',
    403
  );
  requireState(
    request.headers.get('content-type')?.split(';')[0] === 'application/x-www-form-urlencoded' &&
      request.body &&
      (!request.headers.has('content-length') || request.headers.get('content-length') === '71'),
    'Invalid handoff',
    400
  );
  const reader = request.body.getReader();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (text.length + value.byteLength > 71) {
      await reader.cancel();
      requireState(false, 'Invalid handoff', 400);
    }
    text += Buffer.from(value).toString('latin1');
  }
  requireState(/^ticket=[a-f0-9]{64}$/.test(text), 'Invalid handoff', 400);
  const ticket = text.slice(7);
  const grant = lookup(request, id, ticket, false);
  grants.delete(ticket);
  await live(grant);
  const key = random();
  grants.set(key, { ...grant, active: true, expires: Date.now() + ttl * 1000 });
  // A new document starts the same-origin navigation, allowing Strict cookies.
  const path = '/api/modules/databases/' + id + '/explore/proxy';
  return new Response(
    `<!doctype html><meta http-equiv="refresh" content="0;url=${path}"><a href="${path}">Open Explorer</a>`,
    {
      headers: {
        'Set-Cookie':
          cookie + '=' + key + '; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + ttl,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      },
    }
  );
}
export async function authorizeExplorer(request: Request, id: string) {
  const raw = request.headers
    .get('cookie')
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(cookie + '='));
  const grant = lookup(request, id, raw?.slice(cookie.length + 1) ?? '', true);
  const origin = 'https://' + grant.host;
  const site = request.headers.get('sec-fetch-site');
  requireState(
    !site || site === 'same-origin' || site === 'none',
    'Cross-origin request denied',
    403
  );
  if (!['GET', 'HEAD'].includes(request.method) || request.headers.has('origin'))
    requireState(request.headers.get('origin') === origin, 'Invalid Explorer origin', 403);
  requireState(
    request.headers.get('sec-fetch-dest') !== 'serviceworker' &&
      !request.headers.has('service-worker'),
    'Service workers disabled',
    403
  );
  await live(grant);
  return grant;
}
