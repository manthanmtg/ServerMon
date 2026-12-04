import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';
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

async function requireAdmin(): Promise<boolean> {
  const session = (await getSession()) as { user?: { role?: string } } | null;
  return Boolean(session?.user?.role === 'admin');
}

async function loadInstance(id: string): Promise<IWahaInstance | null> {
  await connectDB();
  // apiKey is select:false in the schema; the proxy needs the raw key to inject
  // the X-Api-Key header, so it must be explicitly included.
  return (await WahaInstance.findById(id).select('+apiKey').lean<IWahaInstance | null>()) ?? null;
}

function proxyHeaders(request: Request, apiKey: string): Headers {
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase()) && key.toLowerCase() !== 'x-api-key') {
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
    const location = upstream.headers.get('location');
    if (location) {
      try {
        const resolved = new URL(location, upstreamUrl);
        if (resolved.origin === new URL(base).origin) {
          headers.set(
            'location',
            `${proxyBasePath}/${resolved.pathname.replace(/^\//, '')}${resolved.search}`
          );
        }
      } catch (error) {
        log.debug('Ignoring unparseable redirect Location', error);
      }
    }

    const contentType = headers.get('content-type') ?? '';
    if (contentType.includes('text/html')) {
      // HTML must be buffered to inject <base href>; everything else streams.
      const html = await upstream.text();
      const injected = html.replace(
        /<head([^>]*)>/i,
        `<head$1><base href="${proxyBasePath}/dashboard/">`
      );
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
