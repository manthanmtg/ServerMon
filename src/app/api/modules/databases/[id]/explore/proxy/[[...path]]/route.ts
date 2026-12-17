import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { authorizeExplorer } from '@/lib/databases/explorerOrigin';
import { DatabaseFault, requireState } from '@/lib/databases/runtime';

import {
  buildExplorerProxyPath,
  getManagedDatabaseExplorerTarget,
  touchManagedDatabaseExplorerActivity,
} from '@/lib/databases/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:databases:explore:proxy');
function proxyHeaders(request: Request, cookies: Map<string, string>) {
  const headers = new Headers();
  for (const key of [
    'accept',
    'accept-language',
    'content-type',
    'x-requested-with',
    'user-agent',
  ]) {
    const value = request.headers.get(key);
    if (value) headers.set(key, value);
  }
  if (cookies.size) headers.set('cookie', [...cookies].map(([k, v]) => k + '=' + v).join('; '));
  return headers;
}

// Sidecars may need their own session cookie. It stays in this grant's
// server-side jar and never reaches either browser origin.
function storeCookies(headers: Headers, cookies: Map<string, string>) {
  for (const line of headers.getSetCookie()) {
    const [pair, ...attrs] = line.split(';');
    const match = /^([a-zA-Z0-9_.-]{1,64})=([!-:<>-~]{0,2048})$/.exec(pair);
    if (!match) continue;
    const [, key, value] = match;
    if (!value || attrs.some((a) => /^\s*max-age=0$/i.test(a))) cookies.delete(key);
    else if (cookies.size < 12 || cookies.has(key)) cookies.set(key, value);
  }
}
function bounded(stream: ReadableStream<Uint8Array> | null, limit: number) {
  let bytes = 0;
  return (
    stream?.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytes += chunk.byteLength;
          if (bytes > limit) throw new DatabaseFault('Explorer transfer limit exceeded', 413);
          controller.enqueue(chunk);
        },
      })
    ) ?? null
  );
}

function normalizePath(path: string): string {
  return `/${path.replace(/^\/+|\/+$/g, '')}`;
}

function rewriteExplorerLocation(input: {
  location: string;
  requestUrl: URL;
  upstreamUrl: URL;
  upstreamBasePath?: string;
  proxyBasePath: string;
}): string {
  const resolvedLocation = new URL(input.location, input.upstreamUrl);
  requireState(
    resolvedLocation.origin === input.upstreamUrl.origin,
    'External redirect refused',
    502
  );

  const normalizedProxyBasePath = `${normalizePath(input.proxyBasePath)}/`;
  const normalizedUpstreamBasePath = input.upstreamBasePath
    ? normalizePath(input.upstreamBasePath)
    : undefined;
  const upstreamPath =
    normalizedUpstreamBasePath &&
    (resolvedLocation.pathname === normalizedUpstreamBasePath ||
      resolvedLocation.pathname.startsWith(`${normalizedUpstreamBasePath}/`))
      ? resolvedLocation.pathname.slice(normalizedUpstreamBasePath.length).replace(/^\/+/, '')
      : resolvedLocation.pathname.replace(/^\/+/, '');
  const externalPath = `${normalizedProxyBasePath}${upstreamPath}`;

  return `${input.requestUrl.origin}${externalPath}${resolvedLocation.search}${resolvedLocation.hash}`;
}

function responseHeaders(input: {
  upstream: Response;
  requestUrl: URL;
  upstreamUrl: URL;
  upstreamBasePath?: string;
  proxyBasePath: string;
}): Headers {
  const { upstream } = input;
  const headers = new Headers({
    'cache-control': 'private, no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'content-security-policy':
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'; object-src 'none'",
  });
  for (const key of ['content-type', 'content-disposition', 'content-language']) {
    const value = upstream.headers.get(key);
    if (value) headers.set(key, value);
  }
  const location = upstream.headers.get('location');
  if (location) {
    headers.set('location', rewriteExplorerLocation({ ...input, location }));
  }
  return headers;
}

function htmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function shouldRewriteHtml(upstream: Response): boolean {
  return upstream.headers.get('content-type')?.toLowerCase().includes('text/html') ?? false;
}

function injectProxyBaseHref(html: string, proxyBasePath: string): string {
  if (/<base\s/i.test(html)) return html;

  const baseHref = `${normalizePath(proxyBasePath)}/`;
  const baseTag = `<base href="${htmlAttribute(baseHref)}">`;
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, (head) => `${head}${baseTag}`);
  }
  return `${baseTag}${html}`;
}

function buildUpstreamPath(basePath: string | undefined, path: string[]): string {
  const normalizedBase = basePath ? `/${basePath.replace(/^\/+|\/+$/g, '')}` : '';
  const nestedPath = path.map(encodeURIComponent).join('/');
  if (normalizedBase && nestedPath) return `${normalizedBase}/${nestedPath}`;
  if (normalizedBase) return `${normalizedBase}/`;
  return `/${nestedPath}`;
}

async function proxyExplorerRequest(
  request: Request,
  { params }: { params: Promise<{ id: string; path?: string[] }> }
) {
  try {
    const { id, path = [] } = await params;
    const grant = await authorizeExplorer(request, id);
    requireState(
      path.every(
        (segment) =>
          segment &&
          segment !== '.' &&
          segment !== '..' &&
          !segment.includes('/') &&
          !segment.includes('\\')
      ),
      'Invalid explorer path',
      400
    );
    const target = await getManagedDatabaseExplorerTarget(id, grant.actor);
    const requestUrl = new URL('https://' + grant.host);
    const proxyBasePath = buildExplorerProxyPath(id);
    const upstreamUrl = new URL(
      buildUpstreamPath(target.upstreamBasePath, path),
      `http://127.0.0.1:${target.port}`
    );
    upstreamUrl.search = new URL(request.url).search;

    const max = 8 * 1024 * 1024;
    const length = Number(request.headers.get('content-length') ?? 0);
    requireState(
      Number.isSafeInteger(length) && length >= 0 && length <= max,
      'Explorer upload limit is 8 MiB',
      413
    );
    const init: RequestInit & { duplex: 'half' } = {
      method: request.method,
      headers: proxyHeaders(request, grant.cookies),
      body: bounded(request.body, max),
      duplex: 'half',
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(60000)]),
    };
    const upstream = await fetch(upstreamUrl, init);
    storeCookies(upstream.headers, grant.cookies);
    await touchManagedDatabaseExplorerActivity(id);

    const headers = responseHeaders({
      upstream,
      requestUrl,
      upstreamUrl,
      upstreamBasePath: target.upstreamBasePath,
      proxyBasePath,
    });

    if (request.method !== 'HEAD' && shouldRewriteHtml(upstream)) {
      return new Response(
        injectProxyBaseHref(
          await new Response(bounded(upstream.body, 4 * 1024 * 1024)).text(),
          proxyBasePath
        ),
        {
          status: upstream.status,
          statusText: upstream.statusText,
          headers,
        }
      );
    }

    return new Response(bounded(upstream.body, 64 * 1024 * 1024), {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  } catch (error: unknown) {
    if (error instanceof DatabaseFault)
      return NextResponse.json({ error: error.message }, { status: error.status });
    const message = 'Failed to proxy database explorer';
    log.error('Failed to proxy database explorer', { error: message });
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

export const GET = proxyExplorerRequest;
export const HEAD = proxyExplorerRequest;
export const POST = proxyExplorerRequest;
export const PUT = proxyExplorerRequest;
export const PATCH = proxyExplorerRequest;
export const DELETE = proxyExplorerRequest;
