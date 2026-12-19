import { Socket } from 'node:net';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { pipeline } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { createLogger } from '../logger';
import { allowed, exchange } from './access';
import { entry, prefix, type Config } from './config';
import { inspect } from './runtime';
import { counters } from './stats';
import { proof, registerGateway } from './connection';
import { currentConfig } from './setup';
import { hostCommand } from './host';

const log = createLogger('orca:gateway');
export function staticPath(url: string) {
  const path = url.split('?')[0];
  if (url.length > 2048 || /[\\#\s]/.test(url) || !path.startsWith(prefix + '/')) return;
  const rest = path.slice(prefix.length);
  if (
    path !== entry &&
    !/^\/(?:assets|cmaps|wasm|standard_fonts)\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(rest)
  )
    return;
  return url.slice(prefix.length);
}

function forward(a: WebSocket, b: WebSocket) {
  a.on('message', (data, binary) => {
    if (b.readyState !== WebSocket.OPEN || b.bufferedAmount > 16 * 1024 * 1024) {
      a.close(1013);
      return;
    }
    a.pause();
    b.send(data, { binary }, (error) => {
      if (error) a.terminate();
      else a.resume();
    });
  });
  a.on('error', () => b.terminate());
  a.once('close', (code, reason) => {
    if (b.readyState === WebSocket.CONNECTING) b.terminate();
    else if (b.readyState === WebSocket.OPEN)
      b.close([1005, 1006, 1015].includes(code) ? 1011 : code, reason);
  });
}

function proxyAsset(req: IncomingMessage, res: ServerResponse, path: string, c: Config) {
  const upstream = request(
    {
      host: '127.0.0.1',
      port: c.port,
      path,
      method: req.method,
      timeout: 15000,
      headers: { 'accept-encoding': req.headers['accept-encoding'] ?? 'identity' },
    },
    (response) => {
      for (const name of [
        'content-type',
        'content-length',
        'content-encoding',
        'vary',
        'x-frame-options',
        'content-security-policy',
        'cross-origin-resource-policy',
      ]) {
        const value = response.headers[name];
        if (value) res.appendHeader(name, value);
      }
      res.statusCode = response.statusCode ?? 502;
      pipeline(response, res, (err) => {
        if (err) counters.errors++;
      });
    }
  );
  upstream.on('timeout', () => upstream.destroy());
  upstream.on('error', () => {
    counters.errors++;
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  res.on('close', () => upstream.destroy());
  upstream.end();
}

export function gateway(c: Config) {
  const host = new URL(c.client).host;
  const maxPayload = 16 * 1024 * 1024;
  const ws = new WebSocketServer({ noServer: true, maxPayload, perMessageDeflate: false });
  let pending: Promise<boolean> | undefined;
  let until = 0;
  function ready() {
    if (!pending || Date.now() > until) {
      // Share even slow probes across simultaneous asset requests.
      until = Infinity;
      pending = inspect(c)
        .then((result) => result.status === 'ready')
        .catch(() => false)
        .finally(() => {
          until = Date.now() + 3000;
        });
    }
    return pending;
  }
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      'frame-ancestors ' +
        c.app +
        "; base-uri 'none'; object-src 'none'; connect-src 'self' " +
        c.client.replace('https:', 'wss:')
    );
    const fail = (status: number) => {
      res.writeHead(status);
      res.end('Orca unavailable. Reopen Workspace from ServerMon.');
    };
    void (async () => {
      if (req.headers.host !== host) return fail(403);
      // Prove this hostname reaches this exact ServerMon process before
      // sending a one-time login ticket or pairing fragment to it.
      const nonce = req.url?.match(/^\/verify\/([a-f0-9]{48})$/)?.[1];
      if (c.guided && nonce && req.method === 'GET') {
        if (req.headers.origin !== c.app) return fail(403);
        res.setHeader('Access-Control-Allow-Origin', c.app);
        res.end(proof(nonce));
        return;
      }
      if (req.method === 'POST' && req.url === '/exchange') {
        if (req.headers.origin !== c.app || req.headers['content-length'] !== '64')
          return fail(403);
        res.setHeader('Access-Control-Allow-Origin', c.app);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        let code = '';
        for await (const chunk of req) code += chunk;
        const cookie = /^[a-f0-9]{64}$/.test(code) && (await exchange(c, code));
        if (!cookie) return fail(403);
        res.setHeader('Set-Cookie', cookie);
        res.writeHead(204);
        res.end();
        return;
      }
      const path = staticPath(req.url ?? '');
      if (!path || !['GET', 'HEAD'].includes(req.method ?? '')) return fail(404);
      if (!(await allowed(c, req.headers.cookie))) return fail(403);
      if (!(await ready())) return fail(503);
      // The pinned entry puts its only stylesheet after dozens of module
      // preloads. Start it with the document, before Orca switches views.
      if (path.split('?')[0] === '/web-index.html')
        res.setHeader(
          'Link',
          '<' + prefix + '/assets/client-CwhxnxZU.css>; rel=preload; as=style; crossorigin'
        );
      // Permit Chromium to coalesce simultaneous module/style preloads while requiring validation on reuse.
      if (path.startsWith('/assets/'))
        res.setHeader('Cache-Control', 'private, no-cache, must-revalidate');
      proxyAsset(req, res, path, c);
    })().catch(() => {
      counters.errors++;
      if (!res.headersSent) fail(503);
      else res.destroy();
    });
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.maxConnections = 128;
  server.on('upgrade', (req, socket, head) => {
    if (!(socket instanceof Socket)) return socket.destroy();
    socket.on('error', () => socket.destroy());
    socket.setTimeout(30000, () => socket.destroy());
    const deny = () => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    if (
      req.method !== 'GET' ||
      req.headers.upgrade?.toLowerCase() !== 'websocket' ||
      req.headers['sec-websocket-version'] !== '13' ||
      !/^[+/0-9A-Za-z]{22}==$/.test(req.headers['sec-websocket-key'] ?? '') ||
      req.headers.host !== host ||
      req.headers.origin !== c.client ||
      (req.url !== prefix && req.url !== prefix + '?orca-client=web') ||
      req.headers['sec-websocket-protocol'] ||
      ws.clients.size >= 32
    )
      return void deny();
    void (async () => {
      const check = async () => {
        if (!(await allowed(c, req.headers.cookie).catch(() => false))) return false;
        // Recheck host delegation when opening a root session and while it stays open.
        if (c.user !== 'root') return true;
        return hostCommand('root', 'check', undefined, 3000).then(
          () => true,
          () => false
        );
      };
      if (!(await check()) || !(await ready()) || socket.destroyed || ws.clients.size >= 32)
        return deny();
      const backend = new WebSocket(
        'ws://127.0.0.1:' + c.port + '/' + (req.url ?? prefix).slice(prefix.length),
        { maxPayload, handshakeTimeout: 5000, perMessageDeflate: false }
      );
      socket.once('close', () => backend.terminate());
      backend.on('error', () => {
        counters.errors++;
        if (backend.readyState !== WebSocket.OPEN) socket.destroy();
      });
      backend.once('open', () => {
        if (socket.destroyed || ws.clients.size >= 32) {
          backend.terminate();
          return deny();
        }
        ws.handleUpgrade(req, socket, head, (client) => {
          socket.setTimeout(0);
          counters.connections++;
          forward(client, backend);
          forward(backend, client);
          let alive = true;
          client.on('pong', () => {
            alive = true;
          });
          const timer = setInterval(async () => {
            if (!alive) return client.terminate();
            alive = false;
            client.ping();
            if (!(await check())) {
              backend.terminate();
              client.close(1008, 'Session ended');
            }
          }, 10000);
          client.once('close', () => {
            clearInterval(timer);
            counters.connections--;
          });
        });
      });
    })().catch(() => socket.destroy());
  });
  return server;
}

export function startGateway() {
  let active: { key: string; pending: Promise<void> } | undefined;
  const start = (c: Config) => {
    const key = JSON.stringify(c);
    if (active)
      return active.key === key
        ? active.pending
        : Promise.reject(new Error('Different gateway active'));
    const server = gateway(c);
    const pending = new Promise<void>((resolve, reject) => {
      server.on('error', () => {
        active = undefined;
        reject(new Error('Gateway unavailable'));
      });
      server.listen(c.gateway, '127.0.0.1', resolve);
    });
    active = { key, pending };
    return pending;
  };
  registerGateway(start);
  void currentConfig()
    .then((c) => c && start(c))
    .catch(() => log.error('Orca gateway unavailable. Check the database and gateway port.'));
}
