/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { jar, mockGetExplorerTarget, mockTouchExplorerActivity } = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  mockGetExplorerTarget: vi.fn(),
  mockTouchExplorerActivity: vi.fn(),
}));

vi.mock('@/lib/databases/explorerOrigin', () => ({
  authorizeExplorer: async () => ({
    actor: 'testuser',
    host: 'isolated.example.net',
    cookies: jar,
  }),
}));
vi.mock('@/lib/databases/service', () => ({
  buildExplorerProxyPath: (id: string) =>
    `/api/modules/databases/${encodeURIComponent(id)}/explore/proxy/`,
  getManagedDatabaseExplorerTarget: mockGetExplorerTarget,
  touchManagedDatabaseExplorerActivity: mockTouchExplorerActivity,
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { GET, POST } from './route';

describe('/api/modules/databases/[id]/explore/proxy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    jar.clear();
    global.fetch = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
  });

  it('isolates ServerMon cookies and authorization from the sidecar', async () => {
    mockGetExplorerTarget.mockResolvedValue({ port: 49152 });
    const upstream = vi
      .fn()
      .mockResolvedValue(new Response('ok', { headers: { 'Set-Cookie': 'session=bad' } }));
    global.fetch = upstream;
    const res = await GET(
      new Request('http://localhost/proxy', {
        headers: { Cookie: 'session=admin', Authorization: 'Bearer test' },
      }),
      { params: Promise.resolve({ id: 'db-1' }) }
    );
    const headers = upstream.mock.calls[0][1].headers;
    expect(headers.has('cookie')).toBe(false);
    expect(headers.has('authorization')).toBe(false);
    expect(res.headers.has('set-cookie')).toBe(false);
    await GET(
      new Request('https://isolated.example.net/proxy', { headers: { cookie: 'session=hub' } }),
      { params: Promise.resolve({ id: 'db-1' }) }
    );
    expect(upstream.mock.calls[1][1].headers.get('cookie')).toBe('session=bad');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });
  it('preserves the explorer upstream base path for iframe root requests', async () => {
    mockGetExplorerTarget.mockResolvedValue({
      port: 49152,
      upstreamBasePath: '/api/modules/databases/db-1/explore/proxy/',
    });

    const res = await GET(
      new Request('http://localhost/api/modules/databases/db-1/explore/proxy/'),
      { params: Promise.resolve({ id: 'db-1' }) }
    );

    expect(res.status).toBe(200);
    expect(global.fetch).toHaveBeenCalledWith(
      new URL('http://127.0.0.1:49152/api/modules/databases/db-1/explore/proxy/'),
      expect.objectContaining({ method: 'GET' })
    );
    expect(mockTouchExplorerActivity).toHaveBeenCalledWith('db-1');
  });

  it('appends nested explorer paths after the upstream base path', async () => {
    mockGetExplorerTarget.mockResolvedValue({
      port: 49152,
      upstreamBasePath: '/api/modules/databases/db-1/explore/proxy/',
    });

    await GET(new Request('http://localhost/api/modules/databases/db-1/explore/proxy/status?x=1'), {
      params: Promise.resolve({ id: 'db-1', path: ['status'] }),
    });

    expect(global.fetch).toHaveBeenCalledWith(
      new URL('http://127.0.0.1:49152/api/modules/databases/db-1/explore/proxy/status?x=1'),
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('rewrites root-relative explorer redirects back through the proxy', async () => {
    mockGetExplorerTarget.mockResolvedValue({
      port: 49152,
      upstreamBasePath: undefined,
    });
    global.fetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: '/index.php?route=/' },
      })
    );

    const res = await GET(
      new Request('http://localhost/api/modules/databases/db-1/explore/proxy/'),
      { params: Promise.resolve({ id: 'db-1' }) }
    );

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(
      'https://isolated.example.net/api/modules/databases/db-1/explore/proxy/index.php?route=/'
    );
  });

  it('keeps prefixed explorer redirects on the public proxy path', async () => {
    mockGetExplorerTarget.mockResolvedValue({
      port: 49152,
      upstreamBasePath: '/api/modules/databases/db-1/explore/proxy/',
    });
    global.fetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: {
          location: '/api/modules/databases/db-1/explore/proxy/login?next=%2F',
        },
      })
    );

    const res = await GET(
      new Request('http://localhost/api/modules/databases/db-1/explore/proxy/'),
      { params: Promise.resolve({ id: 'db-1' }) }
    );

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(
      'https://isolated.example.net/api/modules/databases/db-1/explore/proxy/login?next=%2F'
    );
  });

  it('injects a base href into html responses so relative pgweb assets stay under the proxy', async () => {
    mockGetExplorerTarget.mockResolvedValue({
      port: 49152,
      upstreamBasePath: '/api/modules/databases/db-1/explore/proxy/',
    });
    global.fetch = vi.fn().mockResolvedValue(
      new Response(
        '<!doctype html><html><head><title>pgweb</title><link rel="stylesheet" href="static/css/app.css"></head><body></body></html>',
        {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': '123' },
        }
      )
    );

    const res = await GET(
      new Request('http://localhost/api/modules/databases/db-1/explore/proxy'),
      {
        params: Promise.resolve({ id: 'db-1' }),
      }
    );

    await expect(res.text()).resolves.toContain(
      '<base href="/api/modules/databases/db-1/explore/proxy/">'
    );
    expect(res.headers.get('content-length')).toBeNull();
  });
  it('blocks oversized uploads, traversal and external redirects', async () => {
    mockGetExplorerTarget.mockResolvedValue({ port: 49152 });
    expect(
      (
        await POST(
          new Request('https://isolated.example.net', {
            method: 'POST',
            headers: { 'content-length': '99999999' },
          }),
          { params: Promise.resolve({ id: 'db-1' }) }
        )
      ).status
    ).toBe(413);
    expect(
      (
        await GET(new Request('https://isolated.example.net'), {
          params: Promise.resolve({ id: 'db-1', path: ['..'] }),
        })
      ).status
    ).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
    global.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/' } })
      );
    expect(
      (
        await GET(new Request('https://isolated.example.net'), {
          params: Promise.resolve({ id: 'db-1' }),
        })
      ).status
    ).toBe(502);
  });
});
