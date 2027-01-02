/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockFetch, mockFindById, mockSelect, mockLean } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockFetch: vi.fn(),
  mockFindById: vi.fn(),
  mockSelect: vi.fn(),
  mockLean: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/fetch-utils', () => ({ resilientFetch: mockFetch }));
// The parent instances route is imported for requireAdmin; stub its heavy
// service dependencies.
vi.mock('@/lib/waha/service', () => ({
  WahaCreateSchema: { safeParse: vi.fn() },
  createWahaInstance: vi.fn(),
  listWahaInstances: vi.fn(),
}));
vi.mock('@/models/WahaInstance', () => ({
  default: { findById: mockFindById },
  maskApiKey: (key: string) => (key.length <= 4 ? '••••' : `••••${key.slice(-4)}`),
}));

import { GET } from './route';

function makeInstance() {
  return {
    _id: { toString: () => 'inst-1' },
    name: 'Primary',
    slug: 'primary',
    baseUrl: 'http://127.0.0.1:3000',
    apiKey: 'secret-key-1234',
    enabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

// Reproduces the mongoose findById(id).select('+apiKey').lean() chain with
// spyable links so the test can assert the apiKey field is selected.
function findByIdResolves(doc: unknown) {
  mockLean.mockResolvedValue(doc);
  mockSelect.mockImplementation(() => {
    const thenable = Promise.resolve(doc) as Promise<unknown> & {
      lean: typeof mockLean;
    };
    thenable.lean = mockLean;
    return thenable;
  });
  mockFindById.mockImplementation(() => {
    const thenable = Promise.resolve(doc) as Promise<unknown> & {
      select: typeof mockSelect;
    };
    thenable.select = mockSelect;
    return thenable;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

describe('dashboard route', () => {
  it('serves the proxied dashboard for a loopback instance at zero path', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('<html><head></head><body>ok</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: [] }),
    });
    expect(res.status).toBe(200);
    // Loopback baseUrls are unreachable from the admin's browser, so the
    // proxy fetches the upstream dashboard itself.
    expect(String(mockFetch.mock.calls[0][0])).toBe('http://127.0.0.1:3000/dashboard');
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
    const text = await res.text();
    expect(text).toContain('Read-only preview proxied by ServerMon (sandboxed)');
    expect(text).toContain('<base href="/api/modules/waha/instances/inst-1/dashboard/">');
  });

  it('redirects a non-loopback instance at zero path to the upstream dashboard', async () => {
    findByIdResolves({ ...makeInstance(), baseUrl: 'http://waha.lan:3000' });
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: [] }),
    });
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://waha.lan:3000/dashboard');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('loads the instance with the apiKey field included', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('<html><head></head><body>ok</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    );
    await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['assets', 'app.js'] }),
    });
    expect(mockFindById).toHaveBeenCalledWith('inst-1');
    expect(mockSelect).toHaveBeenCalledWith('+apiKey');
  });

  it('streams a proxied request with the API key injected', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('<html><head></head><body>ok</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['assets', 'app.js'] }),
    });
    expect(res.status).toBe(200);
    const call = mockFetch.mock.calls[0];
    expect(String(call[0])).toBe('http://127.0.0.1:3000/dashboard/assets/app.js');
    const headers = (call[1] as { headers: Headers }).headers;
    expect(headers.get('x-api-key')).toBe('secret-key-1234');
    const text = await res.text();
    expect(text).toContain('<base href="/api/modules/waha/instances/inst-1/dashboard/">');
  });

  it('serves proxied HTML with a script-blocking sandbox CSP', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('<html><head></head><body>ok</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['assets', 'app.js'] }),
    });
    // `sandbox` with NO allow-scripts: the proxied view is an inert preview so
    // upstream HTML can never execute same-origin with the admin's cookies.
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
  });

  it('strips upstream set-cookie headers from proxied responses', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('ok', {
        status: 200,
        headers: { 'content-type': 'text/plain', 'set-cookie': 'evil=1' },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['assets', 'app.js'] }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('returns 502 for an oversized HTML response', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('<html><head></head></html>', {
        status: 200,
        headers: { 'content-type': 'text/html', 'content-length': '6000000' },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['assets', 'app.js'] }),
    });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('WAHA dashboard response too large');
  });

  it('returns 404 for a missing instance', async () => {
    findByIdResolves(null);
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'missing', path: [] }),
    });
    expect(res.status).toBe(404);
  });

  it('returns 401 without an admin session', async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: [] }),
    });
    expect(res.status).toBe(401);
  });

  it('does not forward the ServerMon session cookie or authorization header', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } })
    );
    const res = await GET(
      new Request('http://localhost/x', {
        headers: { cookie: 'servermon-session=xyz', authorization: 'Bearer x' },
      }),
      { params: Promise.resolve({ id: 'inst-1', path: ['assets', 'app.js'] }) }
    );
    expect(res.status).toBe(200);
    const headers = (mockFetch.mock.calls[0][1] as { headers: Headers }).headers;
    expect(headers.get('cookie')).toBeNull();
    expect(headers.get('authorization')).toBeNull();
    expect(headers.get('accept-encoding')).toBeNull();
    expect(headers.get('x-api-key')).toBe('secret-key-1234');
  });

  it('rejects dot-segment path traversal with 400', async () => {
    findByIdResolves(makeInstance());
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['..', 'foo'] }),
    });
    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('forwards query strings to the upstream URL', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } })
    );
    await GET(new Request('http://localhost/x?x=1'), {
      params: Promise.resolve({ id: 'inst-1', path: ['assets'] }),
    });
    expect(String(mockFetch.mock.calls[0][0])).toBe('http://127.0.0.1:3000/dashboard/assets?x=1');
  });

  // A path prefix inside the base URL must survive proxying: joining with
  // `new URL(path, base)` would resolve against the origin and drop /waha.
  it('preserves a path prefix in the base URL when proxying sub-paths', async () => {
    findByIdResolves({ ...makeInstance(), baseUrl: 'http://127.0.0.1:3000/waha' });
    mockFetch.mockResolvedValue(
      new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } })
    );
    await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['assets', 'app.js'] }),
    });
    expect(String(mockFetch.mock.calls[0][0])).toBe(
      'http://127.0.0.1:3000/waha/dashboard/assets/app.js'
    );
  });

  // Mapping: proxy sub-path segment P ↔ upstream /dashboard/P. The upstream
  // Location must be rewritten back to proxyBasePath + (path after /dashboard).
  it('rewrites same-origin upstream redirect locations to the proxy base', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1:3000/dashboard/other' },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['a'] }),
    });
    expect(res.headers.get('location')).toBe('/api/modules/waha/instances/inst-1/dashboard/other');
  });

  it('rewrites nested redirect locations and preserves the query string', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1:3000/dashboard/assets/app.js?v=2' },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['a'] }),
    });
    expect(res.headers.get('location')).toBe(
      '/api/modules/waha/instances/inst-1/dashboard/assets/app.js?v=2'
    );
  });

  it('rewrites redirect locations outside the upstream /dashboard root best-effort', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1:3000/other-place' },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['a'] }),
    });
    expect(res.headers.get('location')).toBe(
      '/api/modules/waha/instances/inst-1/dashboard/other-place'
    );
  });

  it('streams non-HTML responses unchanged', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('binary-bytes', {
        status: 200,
        headers: { 'content-type': 'application/javascript' },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['app.js'] }),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('binary-bytes');
  });

  it('returns 502 with a generic message when the upstream fetch fails', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockRejectedValue(new Error('CastError: malformed upstream response'));
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['assets'] }),
    });
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.error).toBe('Failed to proxy WAHA dashboard');
    expect(JSON.stringify(json)).not.toContain('CastError');
  });

  it('escapes and encodes instance IDs in the injected base href and redirect location', async () => {
    const rawId = 'inst"1<script>$&';
    const encodedId = encodeURIComponent(rawId);
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('<html><head></head><body>ok</body></html>', {
        status: 200,
        headers: {
          'content-type': 'text/html',
          location: 'http://127.0.0.1:3000/dashboard/next',
        },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: rawId, path: ['a'] }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('location')).toBe(
      `/api/modules/waha/instances/${encodedId}/dashboard/next`
    );
    const text = await res.text();
    expect(text).toContain(`<base href="/api/modules/waha/instances/${encodedId}/dashboard/">`);
    expect(text).not.toContain('<script>');
  });

  it('sets x-content-type-options nosniff on non-HTML proxied responses', async () => {
    findByIdResolves(makeInstance());
    mockFetch.mockResolvedValue(
      new Response('plain text', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      })
    );
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: ['note.txt'] }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
