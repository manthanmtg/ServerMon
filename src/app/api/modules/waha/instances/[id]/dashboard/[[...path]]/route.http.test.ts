/** @vitest-environment node */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock ONLY the non-HTTP boundaries. The real resilientFetch from
// @/lib/fetch-utils must run against a real node:http upstream so the
// redirect-following and header-rewriting behavior is proven with real
// undici, not synthetic Responses.
vi.mock('@/lib/session', () => ({
  getSession: vi.fn().mockResolvedValue({ user: { role: 'admin' } }),
}));
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));

const { instanceDoc } = vi.hoisted(() => ({
  instanceDoc: { baseUrl: 'http://127.0.0.1:1', apiKey: 'secret-key-4321' },
}));
vi.mock('@/models/WahaInstance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/models/WahaInstance')>();
  const findById = vi.fn(() => {
    const chain = Promise.resolve(instanceDoc) as Promise<unknown> & {
      select: () => typeof chain;
      lean: () => Promise<unknown>;
    };
    chain.select = () => chain;
    chain.lean = () => Promise.resolve(instanceDoc);
    return chain;
  });
  return { ...actual, default: { findById }, maskApiKey: actual.maskApiKey };
});

import { GET } from './route';

interface ReceivedRequest {
  url?: string;
  apiKey?: string;
}

// node:http headers may repeat; the proxy always sends exactly one value.
function headerToString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const instanceId = 'inst-1';
const proxyBasePath = `/api/modules/waha/instances/${instanceId}/dashboard`;
const received: ReceivedRequest[] = [];

let server: http.Server | null = null;
let port = 0;

function startUpstream(onRequest: (req: http.IncomingMessage, res: http.ServerResponse) => void) {
  return new Promise<void>((resolve) => {
    server = http.createServer(onRequest);
    server.listen(0, '127.0.0.1', () => {
      port = (server!.address() as AddressInfo).port;
      resolve();
    });
  });
}

function setInstanceDoc() {
  // Re-point the mocked model doc at the live upstream port for this test.
  instanceDoc.baseUrl = `http://127.0.0.1:${port}`;
  instanceDoc.apiKey = 'secret-key-4321';
}

beforeEach(async () => {
  received.length = 0;
  await startUpstream((req, res) => {
    received.push({ url: req.url, apiKey: headerToString(req.headers['x-api-key']) });
    if (req.url === '/dashboard') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        // Upstream security headers/cookies must never survive the proxy.
        'content-security-policy': 'default-src "self"',
        'set-cookie': 'waha=upstream; Path=/',
      });
      res.end(
        '<html><head><title>WAHA</title></head><body><h1>WAHA dashboard upstream</h1></body></html>'
      );
      return;
    }
    if (req.url === '/dashboard/other.html') {
      res.writeHead(302, { location: `http://127.0.0.1:${port}/dashboard/other.js` });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('upstream');
  });
  setInstanceDoc();
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) => {
    if (!server) return resolve();
    server.close((err) => (err ? reject(err) : resolve()));
  });
  server = null;
});

describe('dashboard proxy against a real HTTP upstream', () => {
  it('proxies the zero-path loopback dashboard with the injected API key and sandboxed preview', async () => {
    const res = await GET(new Request(`http://localhost${proxyBasePath}`), {
      params: Promise.resolve({ id: instanceId, path: [] }),
    });

    expect(res.status).toBe(200);
    // The sandbox CSP replaces the upstream CSP (which carried no sandbox).
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
    // Upstream set-cookie must never be planted on ServerMon's origin.
    expect(res.headers.get('set-cookie')).toBeNull();
    const html = await res.text();
    expect(html).toContain('Read-only preview proxied by ServerMon (sandboxed)');
    expect(html).toContain(`<base href="${proxyBasePath}/">`);

    // The real upstream actually received the request with the stored key.
    expect(received).toHaveLength(1);
    expect(received[0].url).toBe('/dashboard');
    expect(received[0].apiKey).toBe('secret-key-4321');
  });

  it('rewrites an upstream redirect location to the proxy base', async () => {
    const res = await GET(new Request(`http://localhost${proxyBasePath}`), {
      params: Promise.resolve({ id: instanceId, path: ['other.html'] }),
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${proxyBasePath}/other.js`);
    expect(received).toHaveLength(1);
    expect(received[0].url).toBe('/dashboard/other.html');
    expect(received[0].apiKey).toBe('secret-key-4321');
  });

  it('forwards query strings to the real upstream', async () => {
    const res = await GET(new Request(`http://localhost${proxyBasePath}/assets?x=1`), {
      params: Promise.resolve({ id: instanceId, path: ['assets'] }),
    });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('upstream');
    expect(received).toHaveLength(1);
    expect(received[0].url).toBe('/dashboard/assets?x=1');
    expect(received[0].apiKey).toBe('secret-key-4321');
  });
});
