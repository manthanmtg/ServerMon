import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../../../route';
import connectDB from '@/lib/db';
import { resilientFetch } from '@/lib/fetch-utils';
import { isLoopbackBaseUrl } from '@/lib/waha/url';
import WahaInstance, { IWahaInstance } from '@/models/WahaInstance';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:dashboard');

// Cap for proxied HTML that must be buffered for <base href> injection (5 MiB).
const MAX_HTML_BUFFER_BYTES = 5_000_000;

// Visible banner injected into the zero-path proxied dashboard HTML. The
// CSP `sandbox` (no allow-scripts) makes the preview inert, so the banner is
// the admin's only hint that scripts are disabled and how to get the full
// dashboard. Inline styles are required: the HTML is third-party proxied
// markup, not ServerMon UI, and external stylesheets will not be resolved.
const DASHBOARD_PREVIEW_BANNER =
  '<div style="position:fixed;top:0;left:0;right:0;z-index:99999;background:#7c2d12;color:#fff;padding:8px 16px;font-family:sans-serif;font-size:13px;text-align:center;">Read-only preview proxied by ServerMon (sandboxed). WAHA scripts are disabled here — for the full dashboard, expose WAHA on all interfaces during deploy and open it directly.</div>';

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
  // Frame-busting / CSP headers must not survive the proxy: upstream CSP/XFO
  // would refuse to render inside ServerMon's iframe, and upstream set-cookie
  // would plant (or toss) cookies on ServerMon's own origin.
  'content-security-policy',
  'set-cookie',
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

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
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
    const proxyBasePath = `/api/modules/waha/instances/${encodeURIComponent(id)}/dashboard`;
    const zeroPath = path.length === 0;

    // Primary path: WAHA's Next.js dashboard references /_next assets with
    // absolute paths, so full proxying is not viable. Redirect to the upstream
    // dashboard to keep a stable bookmarkable ServerMon URL — except for
    // loopback baseUrls (the default managed deploy binds 127.0.0.1): the
    // admin's browser cannot reach `${base}/dashboard` directly there, so the
    // proxy serves the dashboard HTML itself.
    if (zeroPath && !isLoopbackBaseUrl(base)) {
      return NextResponse.redirect(`${base}/dashboard`, 307);
    }

    // Path segments come from the URL; reject dot segments so they can never
    // escape the upstream /dashboard prefix after joining.
    if (path.some((segment) => segment === '.' || segment === '..')) {
      return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
    }

    const requestUrl = new URL(request.url);
    // Build the upstream URL by concatenation so a path prefix inside the
    // base URL (e.g. https://host/waha) is preserved — `new URL(path, base)`
    // would discard it and resolve against the origin root instead.
    const upstreamPath = zeroPath
      ? 'dashboard'
      : ['dashboard', ...path.map(encodeURIComponent)].join('/');
    const upstreamUrl = new URL(`${base}/${upstreamPath}${requestUrl.search}`);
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
    headers.set('x-content-type-options', 'nosniff');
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
      // Best-effort size guard: refuse to buffer a huge HTML body (when the
      // upstream reports content-length). Without content-length we proceed —
      // a streaming-read limit is out of scope here.
      const contentLength = Number(upstream.headers.get('content-length'));
      if (Number.isFinite(contentLength) && contentLength > MAX_HTML_BUFFER_BYTES) {
        return NextResponse.json({ error: 'WAHA dashboard response too large' }, { status: 502 });
      }
      const html = await upstream.text();
      const baseTag = `<base href="${escapeHtmlAttribute(`${proxyBasePath}/`)}">`;
      const baseInjected = html.replace(/<head([^>]*)>/i, (head) => `${head}${baseTag}`);
      let injected = baseInjected;
      if (zeroPath) {
        // Inject after <body> when present so the banner renders; otherwise
        // prepend it so it is still visible.
        const withBanner = baseInjected.replace(/(<body[^>]*>)/i, `$1${DASHBOARD_PREVIEW_BANNER}`);
        injected =
          withBanner === baseInjected ? `${DASHBOARD_PREVIEW_BANNER}${baseInjected}` : withBanner;
      }
      // Sandboxed preview: the injected HTML is served from ServerMon's own
      // origin, so a compromised WAHA server must never be able to run scripts
      // with the admin's cookies. `sandbox` (without allow-scripts) renders the
      // document inert — the primary dashboard path is the 307 redirect above.
      headers.set('content-security-policy', 'sandbox');
      return new Response(injected, { status: upstream.status, headers });
    }
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  } catch (error) {
    log.error('WAHA dashboard proxy failed', error);
    // Generic message: raw transport/driver error text must never reach the
    // client from this admin-origin proxy.
    return NextResponse.json({ error: 'Failed to proxy WAHA dashboard' }, { status: 502 });
  }
}

export const GET = proxyDashboardRequest;
export const HEAD = proxyDashboardRequest;
