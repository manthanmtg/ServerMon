/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockGetSession, mockWriteManagedConfig, mockDeleteManagedConfig } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockWriteManagedConfig: vi.fn(),
  mockDeleteManagedConfig: vi.fn(),
}));

vi.mock('@/lib/session', () => ({
  getSession: mockGetSession,
}));

vi.mock('@/lib/nginx/managed-config', () => ({
  writeManagedConfig: mockWriteManagedConfig,
  deleteManagedConfig: mockDeleteManagedConfig,
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  }),
}));

function request(method: string, body?: unknown): NextRequest {
  return new NextRequest('http://localhost/api/modules/nginx/vhosts/app.conf', {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

describe('/api/modules/nginx/vhosts/[id]', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ user: { username: 'admin', role: 'admin' } });
    mockWriteManagedConfig.mockResolvedValue({
      ok: true,
      path: '/etc/nginx/servermon/app.conf',
      output: 'syntax is ok',
    });
    mockDeleteManagedConfig.mockResolvedValue({
      ok: true,
      path: '/etc/nginx/servermon/app.conf',
      output: 'syntax is ok',
    });
  });

  it('updates a managed raw config using the route id as the file name', async () => {
    const { PATCH } = await import('./route');

    const res = await PATCH(request('PATCH', { mode: 'raw', rawConfig: 'server {}' }), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(200);
    expect(mockWriteManagedConfig).toHaveBeenCalledWith({
      fileName: 'app.conf',
      content: 'server {}',
    });
  });

  it('returns 401 on PATCH when unauthenticated', async () => {
    mockGetSession.mockResolvedValue(null);
    const { PATCH } = await import('./route');

    const res = await PATCH(request('PATCH', { mode: 'raw', rawConfig: 'server {}' }), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(mockWriteManagedConfig).not.toHaveBeenCalled();
  });

  it('renders a guided config with default options and writes it', async () => {
    const { PATCH } = await import('./route');

    const res = await PATCH(
      request('PATCH', {
        mode: 'guided',
        domainPattern: 'app.example.com',
        upstreamProtocol: 'http',
        upstreamHost: '127.0.0.1',
        upstreamPort: 3000,
        tlsMode: 'none',
      }),
      { params: Promise.resolve({ id: 'app.conf' }) }
    );

    expect(res.status).toBe(200);
    expect(mockWriteManagedConfig).toHaveBeenCalledTimes(1);
    const [{ fileName, content }] = mockWriteManagedConfig.mock.calls[0];
    expect(fileName).toBe('app.conf');
    expect(content).toContain('listen 80;');
    expect(content).toContain('server_name app.example.com;');
    expect(content).toContain('client_max_body_size 32m;');
    expect(content).toContain('proxy_pass http://127.0.0.1:3000;');
    expect(content).toContain('proxy_read_timeout 60s;');
    expect(content).not.toContain('proxy_http_version 1.1;');
  });

  it('renders a guided TLS config with redirect, websocket, and custom headers', async () => {
    const { PATCH } = await import('./route');

    const res = await PATCH(
      request('PATCH', {
        mode: 'guided',
        domainPattern: 'app.example.com',
        upstreamProtocol: 'https',
        upstreamHost: 'backend.internal',
        upstreamPort: 8443,
        redirectHttp: true,
        websocket: true,
        tlsMode: 'existing',
        certificatePath: '/etc/ssl/certs/app.crt',
        certificateKeyPath: '/etc/ssl/private/app.key',
        maxBodyMb: 128,
        timeoutSeconds: 120,
        headers: { 'X-Custom': 'enabled' },
      }),
      { params: Promise.resolve({ id: 'app.conf' }) }
    );

    expect(res.status).toBe(200);
    const [{ content }] = mockWriteManagedConfig.mock.calls[0];
    expect(content).toContain('return 301 https://$host$request_uri;');
    expect(content).toContain('listen 443 ssl;');
    expect(content).toContain('ssl_certificate /etc/ssl/certs/app.crt;');
    expect(content).toContain('ssl_certificate_key /etc/ssl/private/app.key;');
    expect(content).toContain('client_max_body_size 128m;');
    expect(content).toContain('add_header X-Custom enabled;');
    expect(content).toContain('proxy_pass https://backend.internal:8443;');
    expect(content).toContain('proxy_read_timeout 120s;');
    expect(content).toContain('proxy_http_version 1.1;');
    expect(content).toContain('proxy_set_header Upgrade $http_upgrade;');
  });

  it('decodes URL-encoded route id on PATCH', async () => {
    const { PATCH } = await import('./route');

    const res = await PATCH(request('PATCH', { mode: 'raw', rawConfig: 'server {}' }), {
      params: Promise.resolve({ id: 'my%2Dapp.conf' }),
    });

    expect(res.status).toBe(200);
    expect(mockWriteManagedConfig).toHaveBeenCalledWith({
      fileName: 'my-app.conf',
      content: 'server {}',
    });
  });

  it('returns 400 with validation details for an empty rawConfig', async () => {
    const { PATCH } = await import('./route');

    const res = await PATCH(request('PATCH', { mode: 'raw', rawConfig: '' }), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Invalid input');
    expect(Array.isArray(json.details)).toBe(true);
    expect(json.details.length).toBeGreaterThan(0);
    expect(mockWriteManagedConfig).not.toHaveBeenCalled();
  });

  it('returns 400 when guided mode has an out-of-range upstreamPort', async () => {
    const { PATCH } = await import('./route');

    const res = await PATCH(
      request('PATCH', {
        mode: 'guided',
        domainPattern: 'app.example.com',
        upstreamProtocol: 'http',
        upstreamHost: '127.0.0.1',
        upstreamPort: 70000,
        tlsMode: 'none',
      }),
      { params: Promise.resolve({ id: 'app.conf' }) }
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Invalid input');
    expect(mockWriteManagedConfig).not.toHaveBeenCalled();
  });

  it('returns 500 when guided existing TLS mode omits certificate paths', async () => {
    const { PATCH } = await import('./route');

    const res = await PATCH(
      request('PATCH', {
        mode: 'guided',
        domainPattern: 'app.example.com',
        upstreamProtocol: 'http',
        upstreamHost: '127.0.0.1',
        upstreamPort: 3000,
        tlsMode: 'existing',
      }),
      { params: Promise.resolve({ id: 'app.conf' }) }
    );

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: 'Existing TLS mode requires certificate and key paths',
    });
    expect(mockWriteManagedConfig).not.toHaveBeenCalled();
  });

  it('returns 409 on PATCH when nginx config test fails', async () => {
    const failedResult = {
      ok: false,
      path: '/etc/nginx/servermon/app.conf',
      output: 'nginx: configuration file test failed',
    };
    mockWriteManagedConfig.mockResolvedValue(failedResult);
    const { PATCH } = await import('./route');

    const res = await PATCH(request('PATCH', { mode: 'raw', rawConfig: 'server {' }), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'Nginx config test failed',
      result: failedResult,
    });
  });

  it('returns 500 with error message when writeManagedConfig throws an Error', async () => {
    mockWriteManagedConfig.mockRejectedValue(new Error('disk full'));
    const { PATCH } = await import('./route');

    const res = await PATCH(request('PATCH', { mode: 'raw', rawConfig: 'server {}' }), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'disk full' });
  });

  it('returns 500 with fallback message when writeManagedConfig throws a non-Error', async () => {
    mockWriteManagedConfig.mockRejectedValue('boom');
    const { PATCH } = await import('./route');

    const res = await PATCH(request('PATCH', { mode: 'raw', rawConfig: 'server {}' }), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to update nginx vhost' });
  });

  it('deletes a managed config using the route id as the file name', async () => {
    const { DELETE } = await import('./route');

    const res = await DELETE(request('DELETE'), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(200);
    expect(mockDeleteManagedConfig).toHaveBeenCalledWith('app.conf');
  });

  it('returns 401 on DELETE when unauthenticated', async () => {
    mockGetSession.mockResolvedValue(null);
    const { DELETE } = await import('./route');

    const res = await DELETE(request('DELETE'), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(mockDeleteManagedConfig).not.toHaveBeenCalled();
  });

  it('decodes URL-encoded route id on DELETE', async () => {
    const { DELETE } = await import('./route');

    const res = await DELETE(request('DELETE'), {
      params: Promise.resolve({ id: 'my%2Dapp.conf' }),
    });

    expect(res.status).toBe(200);
    expect(mockDeleteManagedConfig).toHaveBeenCalledWith('my-app.conf');
  });

  it('returns 409 on DELETE when nginx config test fails', async () => {
    const failedResult = {
      ok: false,
      path: '/etc/nginx/servermon/app.conf',
      output: 'nginx: configuration file test failed',
    };
    mockDeleteManagedConfig.mockResolvedValue(failedResult);
    const { DELETE } = await import('./route');

    const res = await DELETE(request('DELETE'), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'Nginx config test failed',
      result: failedResult,
    });
  });

  it('returns 500 with error message when deleteManagedConfig throws an Error', async () => {
    mockDeleteManagedConfig.mockRejectedValue(new Error('permission denied'));
    const { DELETE } = await import('./route');

    const res = await DELETE(request('DELETE'), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'permission denied' });
  });

  it('returns 500 with fallback message when deleteManagedConfig throws a non-Error', async () => {
    mockDeleteManagedConfig.mockRejectedValue('boom');
    const { DELETE } = await import('./route');

    const res = await DELETE(request('DELETE'), {
      params: Promise.resolve({ id: 'app.conf' }),
    });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to delete nginx vhost' });
  });
});
