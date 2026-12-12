/** @vitest-environment node */
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockListRuns, mockLogError } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockListRuns: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('@/lib/session', () => ({
  getSession: mockGetSession,
}));

vi.mock('@/lib/ai-runner/service', () => ({
  getAIRunnerService: () => ({
    listRuns: mockListRuns,
  }),
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: mockLogError,
    debug: vi.fn(),
  }),
}));

import { GET } from './route';

function makeRequest(query = '') {
  const url = `http://localhost/api/modules/ai-runner/runs${query ? `?${query}` : ''}`;
  return new NextRequest(url);
}

describe('AI runner runs route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns unauthorized when no session exists', async () => {
    mockGetSession.mockResolvedValue(null);

    const response = await GET(makeRequest());

    expect(response.status).toBe(401);
    expect(mockListRuns).not.toHaveBeenCalled();
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it('validates and forwards query filters to listRuns', async () => {
    const payload = { runs: [{ _id: 'run-1', status: 'completed' }], total: 1 };
    mockGetSession.mockResolvedValue({ user: { id: 'user-1' } });
    mockListRuns.mockResolvedValue(payload);

    const response = await GET(
      makeRequest(
        'status=completed&triggeredBy=autoflow&agentProfileId=prof-1&workingDirectory=%2Fsrv&search=test&limit=25&offset=5'
      )
    );

    expect(response.status).toBe(200);
    expect(mockListRuns).toHaveBeenCalledWith({
      status: 'completed',
      triggeredBy: 'autoflow',
      agentProfileId: 'prof-1',
      workingDirectory: '/srv',
      search: 'test',
      limit: 25,
      offset: 5,
    });
    expect(await response.json()).toEqual(payload);
  });

  it('treats empty query filter values as undefined', async () => {
    const payload = { runs: [], total: 0 };
    mockGetSession.mockResolvedValue({ user: { id: 'user-1' } });
    mockListRuns.mockResolvedValue(payload);

    const response = await GET(
      makeRequest(
        'status=&triggeredBy=&agentProfileId=%20%20&workingDirectory=&search=&limit=&offset='
      )
    );

    expect(response.status).toBe(200);
    expect(mockListRuns).toHaveBeenCalledWith({
      status: undefined,
      triggeredBy: undefined,
      agentProfileId: undefined,
      workingDirectory: undefined,
      search: undefined,
      limit: undefined,
      offset: undefined,
    });
    expect(await response.json()).toEqual(payload);
  });

  it('returns 400 when status or triggeredBy is invalid', async () => {
    mockGetSession.mockResolvedValue({ user: { id: 'user-1' } });

    const badStatus = await GET(makeRequest('status=bogus'));
    expect(badStatus.status).toBe(400);
    expect(mockListRuns).not.toHaveBeenCalled();

    const badTrigger = await GET(makeRequest('triggeredBy=cron'));
    expect(badTrigger.status).toBe(400);
    expect(mockListRuns).not.toHaveBeenCalled();
  });

  it('returns 400 when limit or offset is invalid', async () => {
    mockGetSession.mockResolvedValue({ user: { id: 'user-1' } });

    const badLimit = await GET(makeRequest('limit=not-a-number'));
    expect(badLimit.status).toBe(400);

    const badOffset = await GET(makeRequest('offset=-2'));
    expect(badOffset.status).toBe(400);
    expect(mockListRuns).not.toHaveBeenCalled();
  });

  it('returns 500 when listRuns throws', async () => {
    const error = new Error('db down');
    mockGetSession.mockResolvedValue({ user: { id: 'user-1' } });
    mockListRuns.mockRejectedValue(error);

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
    expect(mockLogError).toHaveBeenCalledWith('Failed to list AI runner runs', error);
    expect(await response.json()).toEqual({ error: 'Failed to list runs' });
  });
});
