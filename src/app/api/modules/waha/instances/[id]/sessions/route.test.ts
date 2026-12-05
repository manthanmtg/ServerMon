/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockSnapshot } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockSnapshot: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/service', () => ({ getWahaInstanceSessions: mockSnapshot }));

import { WahaHttpError } from '@/lib/waha/client';

import { GET } from './route';

const params = Promise.resolve({ id: 'inst-1' });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

describe('GET .../sessions', () => {
  it('returns the sessions snapshot', async () => {
    mockSnapshot.mockResolvedValue({
      instanceId: 'inst-1',
      instanceName: 'Primary',
      baseUrl: 'http://127.0.0.1:3000',
      sessions: [{ name: 'default', status: 'WORKING' }],
      container: { containerFound: false },
      healthy: true,
      checkedAt: '2026-12-04T00:00:00Z',
    });
    const res = await GET(new Request('http://localhost/x'), { params });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.sessions).toHaveLength(1);
    expect(JSON.stringify(json)).not.toContain('"apiKey"');
  });

  it('returns 401 without an admin session', async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(new Request('http://localhost/x'), { params });
    expect(res.status).toBe(401);
  });

  it('maps not-found to 404', async () => {
    mockSnapshot.mockRejectedValue(new Error('WAHA instance not found'));
    const res = await GET(new Request('http://localhost/x'), { params });
    expect(res.status).toBe(404);
  });

  it('maps a WahaHttpError status code to the response', async () => {
    mockSnapshot.mockRejectedValue(new WahaHttpError(404, 'WAHA /api/sessions failed: HTTP 404'));
    const res = await GET(new Request('http://localhost/x'), { params });
    expect(res.status).toBe(404);
  });

  it('returns 500 with a generic message on unexpected failure', async () => {
    mockSnapshot.mockRejectedValue(new Error('CastError: malformed id "zzz" at path "_id"'));
    const res = await GET(new Request('http://localhost/x'), { params });
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Failed to fetch WAHA sessions');
    expect(JSON.stringify(json)).not.toContain('CastError');
  });
});
