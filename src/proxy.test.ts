/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockJson = vi.fn();
const mockRedirect = vi.fn();
const mockNext = vi.fn();
const mockDecrypt = vi.fn();
const mockUpdateSession = vi.fn();

vi.mock('next/server', () => ({
  NextResponse: {
    json: mockJson,
    redirect: mockRedirect,
    next: mockNext,
  },
}));

vi.mock('@/lib/session-core', () => ({
  decrypt: mockDecrypt,
}));

vi.mock('@/lib/session', () => ({
  updateSession: mockUpdateSession,
}));

function makeRequest(pathname: string, sessionCookie?: string) {
  const nextUrl = new URL(`http://localhost${pathname}`);

  return {
    nextUrl,
    cookies: {
      get: vi.fn().mockReturnValue(sessionCookie ? { value: sessionCookie } : undefined),
    },
  };
}

describe('proxy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockJson.mockReturnValue({ type: 'json' });
    mockRedirect.mockReturnValue({ type: 'redirect' });
    mockNext.mockReturnValue({ type: 'next' });
    mockUpdateSession.mockResolvedValue({ type: 'refreshed' });
  });

  it('rejects anonymous requests to protected API routes before their handlers run', async () => {
    const { proxy } = await import('./proxy');

    const response = await proxy(makeRequest('/api/modules/self-service/install') as never);

    expect(mockJson).toHaveBeenCalledWith({ error: 'Unauthorized' }, { status: 401 });
    expect(response).toEqual({ type: 'json' });
  });

  it('redirects anonymous requests to protected pages to login', async () => {
    const { proxy } = await import('./proxy');

    const response = await proxy(makeRequest('/dashboard') as never);

    expect(mockRedirect).toHaveBeenCalledWith(new URL('http://localhost/login'));
    expect(response).toEqual({ type: 'redirect' });
  });

  it('leaves public token and bootstrap APIs for their route handlers to authenticate', async () => {
    const { proxy } = await import('./proxy');

    const response = await proxy(makeRequest('/api/fleet/nodes/node-1/heartbeat') as never);

    expect(mockDecrypt).not.toHaveBeenCalled();
    expect(mockNext).toHaveBeenCalled();
    expect(response).toEqual({ type: 'next' });
  });

  it('refreshes valid sessions for protected requests', async () => {
    mockDecrypt.mockResolvedValue({ user: { id: 'u1' } });
    const { proxy } = await import('./proxy');
    const request = makeRequest('/dashboard', 'valid-token');

    const response = await proxy(request as never);

    expect(mockUpdateSession).toHaveBeenCalledWith(request);
    expect(response).toEqual({ type: 'refreshed' });
  });

  it('routes CLI v1 requests to their bearer guard and retains the browser session guard elsewhere', async () => {
    const { proxy } = await import('./proxy');
    expect(await proxy(makeRequest('/api/cli/v1/session') as never)).toEqual({ type: 'next' });
    expect(await proxy(makeRequest('/api/cli/v1/resources/fleet.nodes/get') as never)).toEqual({
      type: 'next',
    });
    expect(await proxy(makeRequest('/api/cli/install-info') as never)).toEqual({ type: 'next' });
    expect(await proxy(makeRequest('/api/cli/bundle') as never)).toEqual({ type: 'next' });
    expect(await proxy(makeRequest('/api/cli/v1/settings') as never)).toEqual({ type: 'json' });
    expect(await proxy(makeRequest('/api/fleet/nodes') as never)).toEqual({ type: 'json' });
    expect(mockJson).toHaveBeenCalledTimes(2);
    expect(mockJson).toHaveBeenCalledWith({ error: 'Unauthorized' }, { status: 401 });
    expect(mockDecrypt).not.toHaveBeenCalled();
  });

  it('preserves CLI approval destinations across login redirects and rejects unsafe next paths', async () => {
    const { proxy } = await import('./proxy');

    const linkResp = await proxy(
      makeRequest('/cli/link?callback=http%3A%2F%2F127.0.0.1%3A9999%2Fsecret') as never
    );
    expect(linkResp).toEqual({ type: 'redirect' });
    expect(mockRedirect).toHaveBeenCalledWith(
      new URL(
        'http://localhost/login?next=%2Fcli%2Flink%3Fcallback%3Dhttp%253A%252F%252F127.0.0.1%253A9999%252Fsecret'
      )
    );

    mockDecrypt.mockResolvedValue({ user: { id: 'u1' } });
    await proxy(makeRequest('/login?next=/cli/device?code=ABC-123', 'valid-token') as never);
    expect(mockRedirect).toHaveBeenCalledWith(new URL('http://localhost/cli/device?code=ABC-123'));

    await proxy(makeRequest('/login?next=//evil.example/steal', 'valid-token') as never);
    expect(mockRedirect).toHaveBeenCalledWith(new URL('http://localhost/dashboard'));
  });
});

describe('isolated database hosts', () => {
  it('bypasses ServerMon sessions only on the exchange and proxy paths', async () => {
    vi.stubEnv('SERVERMON_DATABASE_EXPLORER_ORIGIN', 'https://*.tools.example.net');
    vi.stubEnv('SERVERMON_DATABASE_APP_ORIGIN', 'https://hub.example.org');
    try {
      const { proxy } = await import('./proxy');
      const invoke = (path: string) =>
        proxy({
          ...makeRequest(path),
          headers: new Headers({ host: 'a'.repeat(32) + '.tools.example.net' }),
        } as never);
      expect(
        await invoke('/api/modules/databases/' + 'b'.repeat(24) + '/explore/exchange')
      ).toEqual({ type: 'next' });
      expect(await invoke('/login')).toEqual({ type: 'json' });
      expect(mockJson).toHaveBeenCalledWith({ error: 'Not found' }, { status: 404 });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
