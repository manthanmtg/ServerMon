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
  it('redirects to the instance dashboard when no path is given', async () => {
    findByIdResolves(makeInstance());
    const res = await GET(new Request('http://localhost/x'), {
      params: Promise.resolve({ id: 'inst-1', path: [] }),
    });
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://127.0.0.1:3000/dashboard');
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
    expect(text).toContain('<base href="/api/modules/waha/instances/inst-1/dashboard/dashboard/">');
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
});
