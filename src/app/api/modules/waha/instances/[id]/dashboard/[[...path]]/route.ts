import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../../../route';
import connectDB from '@/lib/db';
import { resilientFetch } from '@/lib/fetch-utils';
import WahaInstance, { IWahaInstance } from '@/models/WahaInstance';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:dashboard');

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'content-encoding',
  'content-length',
  'host',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  // Frame-busting / CSP headers must not survive the proxy or the dashboard
  // would refuse to render inside ServerMon's iframe.
  'content-security-policy',
  'x-frame-options',
]);

// Request side: additionally strip anything that could leak the ServerMon
// session to a remote third-party WAHA server (cookie/authorization), and
// accept-encoding because undici negotiates its own encoding.
const REQUEST_STRIPPED_HEADERS = new Set([
  ...HOP_BY_HOP_HEADERS,
  'x-api-key',
  'cookie',
  'authorization',
  'accept-encoding',
]);

async function loadInstance(id: string): Promise<IWahaInstance | null> {
  await connectDB();
  // apiKey is select:false in the schema; the proxy needs the raw key to inject
  // the X-Api-Key header, so it must be explicitly included.
  return (await WahaInstance.findById(id).select('+apiKey').lean<IWahaInstance | null>()) ?? null;
}

function proxyHeaders(request: Request, apiKey: string): Headers {
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!REQUEST_STRIPPED_HEADERS.has(key.toLowerCase())) {
      headers.set(key, value);
    }
  });
  headers.set('X-Api-Key', apiKey);
  return headers;
}

async function proxyDashboardRequest(
  request: Request,
  { params }: { params: Promise<{ id: string; path?: string[] }> }
) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id, path = [] } = await params;
    const instance = await loadInstance(id);
    if (!instance) {
      return NextResponse.json({ error: 'WAHA instance not found' }, { status: 404 });
    }
    const base = instance.baseUrl.replace(/\/+$/, '');
    const proxyBasePath = `/api/modules/waha/instances/${id}/dashboard`;

    // Primary path: WAHA's Next.js dashboard references /_next assets with
    // absolute paths, so full proxying is not viable. Redirect to the upstream
    // dashboard to keep a stable bookmarkable ServerMon URL.
    if (path.length === 0) {
      return NextResponse.redirect(`${base}/dashboard`, 307);
    }

    // Path segments come from the URL; reject dot segments so they can never
    // escape the upstream /dashboard prefix after joining.
    if (path.some((segment) => segment === '.' || segment === '..')) {
      return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
    }

    const requestUrl = new URL(request.url);
    const upstreamPath = ['dashboard', ...path.map(encodeURIComponent)].join('/');
    const upstreamUrl = new URL(`/${upstreamPath}${requestUrl.search}`, base);
    const upstream = await resilientFetch(upstreamUrl, {
      method: request.method,
      headers: proxyHeaders(request, instance.apiKey ?? ''),
      redirect: 'manual',
      timeout: 15_000,
    });

    const headers = new Headers();
    upstream.headers.forEach((value, key) => {
      if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) headers.set(key, value);
    });
    // Round-trip mapping: a proxy sub-path segment P maps to upstream
    // /dashboard/P. So the browser URL for an upstream location is
    // proxyBasePath + (pathname relative to the upstream /dashboard root) —
    // never proxyBasePath + '/dashboard/...', which would map back to
    // upstream /dashboard/dashboard/... (one level too deep).
    const location = upstream.headers.get('location');
    if (location) {
      try {
        const resolved = new URL(location, upstreamUrl);
        if (resolved.origin === new URL(base).origin) {
          // Same-origin upstream: strip a leading /dashboard (path-segment
          // boundary aware) so /dashboard/Y -> {proxyBasePath}/Y. Pathnames
          // without that prefix are passed through best-effort, keeping the
          // full resolved path under the proxy base.
          const strippedPathname = resolved.pathname.replace(/^\/dashboard(?=\/|$)/, '');
          headers.set('location', `${proxyBasePath}${strippedPathname}${resolved.search}`);
        }
      } catch (error) {
        log.debug('Ignoring unparseable redirect Location', error);
      }
    }

    const contentType = headers.get('content-type') ?? '';
    if (contentType.includes('text/html')) {
      // HTML must be buffered to inject <base href>; everything else streams.
      // The base href is the proxy root, so relative dashboard URLs resolve to
      // proxy segments that map back to upstream /dashboard/<segment>.
      const html = await upstream.text();
      const injected = html.replace(/<head([^>]*)>/i, `<head$1><base href="${proxyBasePath}/">`);
      return new Response(injected, { status: upstream.status, headers });
    }
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to proxy WAHA dashboard';
    log.error('WAHA dashboard proxy failed', message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

export const GET = proxyDashboardRequest;
export const HEAD = proxyDashboardRequest;
