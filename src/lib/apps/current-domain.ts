import { readFile } from 'node:fs/promises';
import { request, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import connectDB from '../db';
import { decrypt } from '../session-core';
import ManagedApp from '../../models/ManagedApp';
import { DEPLOYED_PREFIX, isCurrentDomain } from '../../modules/apps/routing';
import { getReleaseRoot } from './paths';

async function signedIn(req: IncomingMessage) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)session=([^;]+)/)?.[1];
  if (!token) return false;
  const session = await decrypt(token).catch(() => null);
  return Boolean(session?.user);
}

function end(res: ServerResponse, status: number, message: string) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(message);
}

// This namespace belongs to the deployed service, outside the Next.js router.
// Authorize every request, including assets, before opening a loopback connection.
export async function serveDeployedApp(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "worker-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
  );
  const raw = req.url ?? '';
  const [pathname] = raw.split('?');
  const domain = DEPLOYED_PREFIX + pathname.slice(DEPLOYED_PREFIX.length).split('/')[0];
  if (!pathname.startsWith(DEPLOYED_PREFIX) || !isCurrentDomain(domain))
    return end(res, 404, 'App not found');
  try {
    const segments = pathname.split('/').map(decodeURIComponent);
    if (
      segments.some(
        (s) => s === '.' || s === '..' || s.includes('/') || s.includes('\\') || s.includes('\0')
      )
    )
      return end(res, 400, 'Invalid path');
  } catch {
    return end(res, 400, 'Invalid path');
  }

  await connectDB();
  const app = await ManagedApp.findOne({ domain })
    .select('slug visibility templateId currentReleaseId')
    .lean();
  if (!app?.currentReleaseId) return end(res, 404, 'App not found');
  if (app.visibility !== 'public' && !(await signedIn(req))) {
    if (
      req.method === 'GET' &&
      (req.headers['sec-fetch-dest'] === 'document' || req.headers.accept?.includes('text/html'))
    ) {
      res.writeHead(302, { Location: '/login?next=' + encodeURIComponent(raw) }).end();
      return;
    }
    return end(res, 401, 'Sign in to ServerMon');
  }
  const isStatic = app.templateId === 'static';
  if (
    !(
      isStatic ? ['GET', 'HEAD'] : ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
    ).includes(req.method ?? '')
  )
    return end(res, 405, 'Method not allowed');
  if (isStatic && pathname === domain) {
    res.writeHead(308, { Location: domain + '/' + raw.slice(pathname.length) }).end();
    return;
  }

  // Use the activated release's port, never an un-deployed change to the settings.
  const root = getReleaseRoot(app.slug, app.currentReleaseId);
  const manifest = await readFile(path.join(root, 'deploy.json'), 'utf8')
    .then((data) => JSON.parse(data))
    .catch(() => null);
  if (
    !manifest ||
    manifest.app !== app.slug ||
    manifest.releaseId !== app.currentReleaseId ||
    !(isStatic
      ? typeof manifest.domain === 'string' && isCurrentDomain(manifest.domain)
      : manifest.domain === domain) ||
    !Number.isInteger(manifest.port) ||
    manifest.port < 1 ||
    manifest.port > 65535 ||
    manifest.port === Number(process.env.PORT || 8912)
  )
    return end(res, 503, 'Deploy this app to activate the URL');

  // Never forward ServerMon cookies, authorization, or client-supplied proxy headers.
  const headers: Record<string, string> = {};
  for (const key of [
    'accept',
    'accept-language',
    'content-type',
    'range',
    'rsc',
    'next-router-state-tree',
    'next-router-prefetch',
    'next-url',
    'next-action',
  ]) {
    const value = req.headers[key];
    if (typeof value === 'string') headers[key] = value;
  }
  if (res.destroyed) return;
  const upstream = request({
    hostname: '127.0.0.1',
    port: manifest.port,
    method: req.method,
    path: isStatic ? raw.slice(domain.length) : raw,
    headers,
    agent: false,
  });
  upstream.setTimeout(60000, () => upstream.destroy(new Error('App timed out')));
  res.once('close', () => upstream.destroy());
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      upstream.once('error', reject);
      upstream.once('response', resolve);
      req.pipe(upstream);
    });
    if (isStatic && response.headers['x-servermon-release'] !== app.currentReleaseId) {
      response.destroy();
      return end(res, 502, 'App release unavailable');
    }
    for (const key of [
      'content-type',
      'content-encoding',
      'content-length',
      'content-range',
      'accept-ranges',
      'content-disposition',
    ]) {
      const value = response.headers[key];
      if (value !== undefined) res.setHeader(key, value);
    }
    if (response.headers.location) {
      const target = new URL(
        response.headers.location,
        'http://127.0.0.1:' + manifest.port + upstream.path
      );
      const route = (isStatic ? domain : '') + target.pathname;
      if (route !== domain && !route.startsWith(domain + '/')) {
        response.destroy();
        return end(res, 502, 'App redirect outside its deployment path');
      }
      res.setHeader('Location', route + target.search + target.hash);
    }
    res.statusCode = response.statusCode ?? 502;
    await pipeline(response, res);
  } catch {
    if (!res.headersSent && !res.destroyed) end(res, 502, 'App unavailable');
    else res.destroy();
  }
}
