/** @vitest-environment node */
import { beforeEach, expect, it, vi } from 'vitest';

const { mockGetSession, mockDeploy } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockDeploy: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/deploy', () => ({ deployWahaInstance: mockDeploy }));

import { POST } from './route';

const params = Promise.resolve({ id: 'inst-1' });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

it('accepts the deploy request with 202 and runs in background', async () => {
  mockDeploy.mockResolvedValue({ id: 'inst-1' });
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(202);
  expect((await res.json()).accepted).toBe(true);
  await vi.waitFor(() => expect(mockDeploy).toHaveBeenCalledWith('inst-1'));
});

it('returns 401 without an admin session', async () => {
  mockGetSession.mockResolvedValue(null);
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(401);
});

it('returns 500 with a generic message on enqueue failure', async () => {
  mockGetSession.mockRejectedValue(new Error('CastError: malformed id "zzz" at path "_id"'));
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(500);
  const json = await res.json();
  expect(json.error).toBe('Failed to enqueue WAHA deploy');
  expect(JSON.stringify(json)).not.toContain('CastError');
});
