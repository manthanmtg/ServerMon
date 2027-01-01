/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockGetSnapshot } = vi.hoisted(() => ({
  mockGetSnapshot: vi.fn(),
}));

vi.mock('@/lib/crons/service', () => ({
  cronsService: { getSnapshot: mockGetSnapshot },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/session', () => ({
  getSession: vi.fn().mockResolvedValue({ user: { role: 'admin' } }),
}));

import { GET } from './route';
import { getSession } from '@/lib/session';

describe('GET /api/modules/crons', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSession).mockResolvedValue({ user: { role: 'admin' } } as Awaited<
      ReturnType<typeof getSession>
    >);
  });

  it('rejects an unauthenticated request without calling the service', async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(mockGetSnapshot).not.toHaveBeenCalled();
  });

  it('handles a session lookup failure without calling the service', async () => {
    vi.mocked(getSession).mockRejectedValue(new Error('session store unavailable'));
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to fetch crons snapshot' });
    expect(mockGetSnapshot).not.toHaveBeenCalled();
  });

  it('does not expose service exception details', async () => {
    mockGetSnapshot.mockRejectedValue(new Error('sensitive host details'));
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to fetch crons snapshot' });
  });

  it('handles non-Error service rejections', async () => {
    mockGetSnapshot.mockRejectedValue('service unavailable');
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to fetch crons snapshot' });
  });

  it('returns the complete snapshot without dropping metadata', async () => {
    const snapshot = { jobs: [], errors: ['inaccessible crontab'], timestamp: '2027-01-01' };
    mockGetSnapshot.mockResolvedValue(snapshot);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(snapshot);
    expect(mockGetSnapshot).toHaveBeenCalledOnce();
  });

  it('returns crons snapshot on success', async () => {
    const snapshot = { jobs: [{ id: '1', command: 'echo hi', minute: '*/5' }] };
    mockGetSnapshot.mockResolvedValue(snapshot);
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.jobs).toHaveLength(1);
  });

  it('returns empty jobs list', async () => {
    mockGetSnapshot.mockResolvedValue({ jobs: [] });
    const res = await GET();
    const json = await res.json();
    expect(json.jobs).toEqual([]);
  });

  it('returns 500 on service error', async () => {
    mockGetSnapshot.mockRejectedValue(new Error('crontab error'));
    const res = await GET();
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Failed to fetch crons snapshot');
  });
});
