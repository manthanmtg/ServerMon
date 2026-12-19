/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server, request } from 'node:http';
import { once } from 'node:events';
import { WebSocketServer, WebSocket } from 'ws';
import { challenge, registerGateway } from './connection';
import { gateway, staticPath } from './gateway';
import { entry, prefix, type Config } from './config';

const access = vi.hoisted(() => ({ active: true, ready: true, host: vi.fn() }));
vi.mock('./host', () => ({ hostCommand: access.host }));
vi.mock('./access', () => ({
  allowed: async (_: unknown, header: string) => access.active && header?.includes('test=owner'),
  exchange: async (_: unknown, code: string) =>
    code === 'a'.repeat(64) ? 'test=owner; Secure' : undefined,
}));
vi.mock('./runtime', () => ({
  inspect: async () => ({ status: access.ready ? 'ready' : 'conflict' }),
}));

const servers: Server[] = [];
async function listen(s: Server) {
  servers.push(s);
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const addr = s.address();
  if (!addr || typeof addr === 'string') throw Error();
  return addr.port;
}
const c: Config = {
  user: 'fixture',
  owner: '1'.repeat(24),
  app: 'https://app.example.org',
  client: 'https://orca.example.org',
  mode: 'external',
  port: 6768,
  gateway: 8919,
};
const auth = {
  host: 'orca.example.org',
  cookie: 'test=owner; session=private',
  authorization: 'Bearer secret',
};
let last: string | undefined;
let credentials: unknown;
let upgrade: string | undefined;
function query(path: string, headers: Record<string, string> = auth, method = 'GET', body = '') {
  return new Promise<{ status?: number; headers: Record<string, unknown>; body: string }>(
    (resolve, reject) => {
      const r = request({ method, host: '127.0.0.1', port: c.gateway, path, headers }, (res) => {
        let result = '';
        res.on('data', (chunk) => (result += chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: result })
        );
      });
      r.on('error', reject);
      r.end(body);
    }
  );
}
function socket(origin = c.client, cookie = auth.cookie, path = prefix + '?orca-client=web') {
  return new WebSocket('ws://127.0.0.1:' + c.gateway + path, {
    headers: { ...auth, origin, cookie },
  });
}
beforeEach(async () => {
  access.active = access.ready = true;
  last = upgrade = undefined;
  const upstream = createServer((req, res) => {
    last = req.url;
    credentials = req.headers.cookie ?? req.headers.authorization;
    res.writeHead(200, {
      'content-type': 'text/html',
      'x-frame-options': 'DENY',
      'set-cookie': 'leak=1',
    });
    res.end('fixture');
  });
  const wss = new WebSocketServer({ server: upstream });
  wss.on('connection', (ws, req) => {
    upgrade = req.url;
    credentials = req.headers.cookie ?? req.headers.authorization;
    ws.on('message', (data, binary) => ws.send(data, { binary }));
  });
  c.port = await listen(upstream);
  c.gateway = await listen(gateway(c));
});
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});
describe('Orca restricted gateway', () => {
  it('restricts the upstream route before URL normalization', () => {
    expect(staticPath(entry)).toBe('/web-index.html');
    expect(staticPath(prefix + '/assets/sub/font-1.woff2?v=2')).toBe(
      '/assets/sub/font-1.woff2?v=2'
    );
    for (const p of [
      '/',
      '/../',
      '/assets/../secret',
      '/assets/%2e%2e/index',
      '/assets//secret',
      '//host',
      '/other',
      '/assets/a%2fb',
      '/assets/a\\b',
    ])
      expect(staticPath(prefix + p)).toBeUndefined();
  });
  it('checks every asset, preserves frame policy, and never relays credentials', async () => {
    expect((await query(entry, { host: auth.host })).status).toBe(403);
    expect((await query(entry, { ...auth, host: 'wrong.example.org' })).status).toBe(403);
    expect(last).toBeUndefined();
    const response = await query(entry + '?v=2');
    expect(last).toBe('/web-index.html?v=2');
    expect(response.body).toBe('fixture');
    expect(response.headers.link).toContain(prefix + '/assets/client-CwhxnxZU.css');
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['content-security-policy']).toContain('frame-ancestors ' + c.app);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(credentials).toBeUndefined();
    expect((await query(entry, auth, 'HEAD')).body).toBe('');
    access.active = false;
    expect((await query(entry)).status).toBe(403);
  });
  it('requires the exact parent origin to exchange a ticket', async () => {
    const body = 'a'.repeat(64);
    expect((await query('/exchange', auth, 'POST', body)).status).toBe(403);
    const r = await query('/exchange', { ...auth, origin: c.app }, 'POST', body);
    expect(r.status).toBe(204);
    expect(r.headers['access-control-allow-origin']).toBe(c.app);
  });
  it('fails closed if the approved listener is missing', async () => {
    access.ready = false;
    expect((await query(entry)).status).toBe(503);
    expect(last).toBeUndefined();
  });
  it('rejects cross-site, anonymous and unexpected socket upgrades', async () => {
    for (const client of [
      socket(c.app),
      socket(c.client, ''),
      socket(c.client, auth.cookie, prefix + '?url=http://localhost'),
    ]) {
      const [err] = await once(client, 'error');
      expect(err.message).toContain('403');
    }
    expect(upgrade).toBeUndefined();
  });
  it('relays native binary and text frames and checks ongoing access', async () => {
    const client = socket();
    try {
      await once(client, 'open');
      expect(upgrade).toBe('/?orca-client=web');
      expect(credentials).toBeUndefined();
      client.send('hello');
      const [text, binary] = await once(client, 'message');
      expect(text.toString()).toBe('hello');
      expect(binary).toBe(false);
      const bytes = Buffer.from([0, 255, 5]);
      client.send(bytes);
      expect(await once(client, 'message')).toEqual([bytes, true]);
      access.active = false;
      const [code] = await once(client, 'close');
      expect(code).toBe(1008);
    } finally {
      client.terminate();
    }
  }, 15000);
});

it('proves a guided gateway to its parent only, without exchanging credentials', async () => {
  registerGateway(async () => {});
  const { nonce, expected } = challenge();
  const original = c.gateway;
  c.gateway = await listen(gateway({ ...c, guided: true }));
  try {
    const headers = { host: 'orca.example.org', origin: c.app };
    const path = '/verify/' + nonce;
    const result = await query(path, headers);
    expect(result.status).toBe(200);
    expect(result.body).toBe(expected);
    expect(result.headers['access-control-allow-origin']).toBe(c.app);
    expect(result.headers['set-cookie']).toBeUndefined();
    expect((await query(path, { ...headers, origin: 'https://other.example.org' })).status).toBe(
      403
    );
    expect((await query(path, { ...headers, host: 'other.example.org' })).status).toBe(403);
    expect((await query(path + '/x', headers)).status).not.toBe(200);
    expect(last).toBeUndefined();
  } finally {
    c.gateway = original;
  }
});

it('blocks a root socket if the host withdraws access, even with a valid browser grant', async () => {
  const original = c.gateway;
  c.gateway = await listen(gateway({ ...c, user: 'root', mode: 'managed', guided: true }));
  try {
    access.host.mockRejectedValueOnce(new Error('no longer approved'));
    const [err] = await once(socket(), 'error');
    expect(err.message).toContain('403');
    expect(access.host).toHaveBeenCalledWith('root', 'check', undefined, 3000);
    expect(upgrade).toBeUndefined();
  } finally {
    c.gateway = original;
  }
});
