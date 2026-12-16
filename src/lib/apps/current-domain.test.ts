/** @vitest-environment node */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encrypt } from '../session-core';
import { serveDeployedApp } from './current-domain';

const { findOne } = vi.hoisted(() => ({ findOne: vi.fn() }));
vi.mock('../db', () => ({ default: vi.fn() }));
vi.mock('../../models/ManagedApp', () => ({ default: { findOne } }));

const servers: Server[] = [];
async function listen(server: Server) {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected local HTTP address');
  return address.port;
}

describe('deployed app access', () => {
  let root: string;
  let url: string;
  let requests: { url?: string; headers: IncomingHttpHeaders }[];
  const domain = '/apps/deployed/docs';
  const app = {
    slug: 'guide',
    currentReleaseId: 'r1',
    visibility: 'private',
    templateId: 'static',
  };
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'servermon-routes-'));
    vi.stubEnv('SERVERMON_APPS_ROOT', root);
    vi.stubEnv('JWT_SECRET', 'test-only-session');
    requests = [];
    app.visibility = 'private';
    app.templateId = 'static';
    findOne.mockImplementation(({ domain: key }) => ({
      select: () => ({ lean: async () => (key === domain ? app : null) }),
    }));
    const port = await listen(
      createServer((req, res) => {
        requests.push({ url: req.url, headers: req.headers });
        res.setHeader('Set-Cookie', 'session=app');
        res.setHeader('X-ServerMon-Release', 'r1');
        res.end('hello');
      })
    );
    const release = path.join(root, 'guide/releases/r1');
    await mkdir(release, { recursive: true });
    await writeFile(
      path.join(release, 'deploy.json'),
      JSON.stringify({ app: 'guide', releaseId: 'r1', port, domain })
    );
    url = 'http://127.0.0.1:' + (await listen(createServer(serveDeployedApp))) + domain;
  });
  afterEach(async () => {
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      server.close();
    }
    await rm(root, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });
  it('requires login on private pages and all assets, including images', async () => {
    const page = await fetch(url + '?view=1', {
      redirect: 'manual',
      headers: { Accept: 'text/html' },
    });
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe(
      '/login?next=' + encodeURIComponent(domain + '?view=1')
    );
    expect(
      (await fetch(url + '/logo.png', { headers: { Cookie: 'session=invalid' } })).status
    ).toBe(401);
    expect(requests).toHaveLength(0);
    const session = await encrypt({ user: { id: 'reader' } });
    const result = await fetch(url + '/logo.png', {
      headers: { Cookie: 'session=' + session, Authorization: 'Bearer secret' },
    });
    expect(await result.text()).toBe('hello');
    expect(requests[0].headers.cookie).toBeUndefined();
    expect(requests[0].headers.authorization).toBeUndefined();
    expect(result.headers.get('set-cookie')).toBeNull();
    expect(result.headers.get('cache-control')).toContain('no-store');
  });
  it('allows public pages and keeps static asset paths and queries relative', async () => {
    app.visibility = 'public';
    const result = await fetch(url + '?view=1');
    expect(await result.text()).toBe('hello');
    expect(requests[0].url).toBe('/?view=1');
    await fetch(url + '/assets/app.css?v=2');
    expect(requests[1].url).toBe('/assets/app.css?v=2');
    expect((await fetch(url + '-other')).status).toBe(404);
    expect((await fetch(url + '/%2fadmin')).status).toBe(400);
    app.visibility = 'private';
    expect((await fetch(url + '/assets/app.css')).status).toBe(401);
  });
  it('preserves Next.js base paths and fails closed without the release', async () => {
    app.visibility = 'public';
    app.templateId = 'nextjs';
    expect((await fetch(url + '/_next/static/chunk.js')).status).toBe(200);
    expect(requests[0].url).toBe(domain + '/_next/static/chunk.js');
    await rm(root, { recursive: true });
    expect((await fetch(url)).status).toBe(503);
  });
});
