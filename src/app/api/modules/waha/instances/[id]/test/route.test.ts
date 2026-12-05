/** @vitest-environment node */
import { beforeEach, expect, it, vi } from 'vitest';

const { mockGetSession, mockCheck } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockCheck: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/service', () => ({ checkWahaInstanceHealth: mockCheck }));

import { POST } from './route';

const params = Promise.resolve({ id: 'inst-1' });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

it('returns the health result', async () => {
  mockCheck.mockResolvedValue({ healthy: true });
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(200);
  expect((await res.json()).healthy).toBe(true);
});

it('returns 401 without an admin session', async () => {
  mockGetSession.mockResolvedValue(null);
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(401);
});

it('maps not-found to 404', async () => {
  mockCheck.mockRejectedValue(new Error('WAHA instance not found'));
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(404);
});

it('returns 500 with a generic message on unexpected failure', async () => {
  mockCheck.mockRejectedValue(new Error('CastError: malformed id "zzz" at path "_id"'));
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(500);
  const json = await res.json();
  expect(json.error).toBe('Failed to check WAHA health');
  expect(JSON.stringify(json)).not.toContain('CastError');
});
