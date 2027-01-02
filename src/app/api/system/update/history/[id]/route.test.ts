/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { mockGetUpdateRunDetails, mockGetSession } = vi.hoisted(() => ({
  mockGetUpdateRunDetails: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock('@/lib/updates/system-service', () => ({
  systemUpdateService: { getUpdateRunDetails: mockGetUpdateRunDetails },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));

import { GET } from './route';

function makeContext(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe('GET /api/system/update/history/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ user: { id: 'admin-id' } });
  });

  it('rejects unauthenticated requests', async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(new NextRequest('http://localhost'), makeContext('run-abc'));
    expect(res.status).toBe(401);
  });

  it('returns update run details', async () => {
    const details = {
      id: '123456',
      status: 'completed',
      startedAt: '2024-01-01T00:00:00Z',
      completedAt: '2024-01-01T00:05:00Z',
      packages: [{ name: 'bash', from: '5.1', to: '5.2' }],
    };
    mockGetUpdateRunDetails.mockResolvedValue(details);
    const res = await GET(new NextRequest('http://localhost'), makeContext('123456'));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.id).toBe('123456');
    expect(json.status).toBe('completed');
    expect(json.packages).toHaveLength(1);
  });

  it('returns 404 when run not found', async () => {
    mockGetUpdateRunDetails.mockResolvedValue(null);
    const res = await GET(new NextRequest('http://localhost'), makeContext('nonexistent'));
    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error).toBe('Update run not found');
  });

  it('returns 500 on service error', async () => {
    mockGetUpdateRunDetails.mockRejectedValue(new Error('db error'));
    const res = await GET(new NextRequest('http://localhost'), makeContext('123456'));
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Failed to get update run details');
  });

  it('does not query the service for an unauthenticated valid ID', async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(new NextRequest('http://localhost'), makeContext('123'));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(mockGetUpdateRunDetails).not.toHaveBeenCalled();
  });

  it('returns 404 when a valid ID has no matching run', async () => {
    mockGetUpdateRunDetails.mockResolvedValue(null);
    const res = await GET(new NextRequest('http://localhost'), makeContext('123'));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Update run not found' });
    expect(mockGetUpdateRunDetails).toHaveBeenCalledWith('123');
  });

  it('normalizes a prefixed uppercase UUID before querying', async () => {
    mockGetUpdateRunDetails.mockResolvedValue({ id: 'found' });
    const res = await GET(
      new NextRequest('http://localhost'),
      makeContext(' servermon_update_ABCDEF12-3456-7890-ABCD-1234567890EF ')
    );
    expect(res.status).toBe(200);
    expect(mockGetUpdateRunDetails).toHaveBeenCalledWith('abcdef12-3456-7890-abcd-1234567890ef');
  });

  it('rejects invalid IDs without querying the service', async () => {
    const res = await GET(new NextRequest('http://localhost'), makeContext('../123'));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Update run not found' });
    expect(mockGetUpdateRunDetails).not.toHaveBeenCalled();
  });

  it('returns a generic error if session lookup fails', async () => {
    mockGetSession.mockRejectedValue(new Error('session store unavailable'));
    const res = await GET(new NextRequest('http://localhost'), makeContext('123'));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to get update run details' });
    expect(mockGetUpdateRunDetails).not.toHaveBeenCalled();
  });
});
