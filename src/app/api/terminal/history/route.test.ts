/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockConnectDB, mockFind, mockGetSession } = vi.hoisted(() => ({
  mockConnectDB: vi.fn().mockResolvedValue(undefined),
  mockFind: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ default: mockConnectDB }));
vi.mock('@/models/TerminalHistory', () => ({
  default: { find: mockFind },
}));
vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { GET } from './route';

describe('GET /api/terminal/history', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnectDB.mockResolvedValue(undefined);
    mockGetSession.mockResolvedValue({ user: { username: 'admin', role: 'admin' } });
  });

  it('requires an authenticated session', async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await GET();

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: 'Unauthorized' });
    expect(mockConnectDB).not.toHaveBeenCalled();
  });

  it('returns terminal history', async () => {
    const history = [{ sessionId: 'sess-1', createdAt: '2024-01-01' }];
    mockFind.mockReturnValue({
      sort: () => ({ limit: () => ({ lean: () => Promise.resolve(history) }) }),
    });
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.history).toHaveLength(1);
  });

  it('returns empty history', async () => {
    mockFind.mockReturnValue({
      sort: () => ({ limit: () => ({ lean: () => Promise.resolve([]) }) }),
    });
    const res = await GET();
    const json = await res.json();
    expect(json.history).toEqual([]);
  });

  it('returns 500 on DB error', async () => {
    mockFind.mockReturnValue({
      sort: () => ({ limit: () => ({ lean: () => Promise.reject(new Error('db error')) }) }),
    });
    const res = await GET();
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Failed to fetch history');
  });

  it('queries the newest 50 entries as plain objects', async () => {
    const history = [{ sessionId: 'newest' }, { sessionId: 'older' }];
    const lean = vi.fn().mockResolvedValue(history);
    const limit = vi.fn().mockReturnValue({ lean });
    const sort = vi.fn().mockReturnValue({ limit });
    mockFind.mockReturnValue({ sort });

    const res = await GET();

    expect(mockConnectDB).toHaveBeenCalledOnce();
    expect(mockFind).toHaveBeenCalledWith();
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(limit).toHaveBeenCalledWith(50);
    expect(lean).toHaveBeenCalledOnce();
    await expect(res.json()).resolves.toEqual({ history });
  });

  it('does not query history without a session', async () => {
    mockGetSession.mockResolvedValue(null);
    await GET();
    expect(mockFind).not.toHaveBeenCalled();
  });

  it('returns a generic error when session lookup fails', async () => {
    mockGetSession.mockRejectedValue(new Error('private session details'));
    const res = await GET();
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: 'Failed to fetch history' });
    expect(mockConnectDB).not.toHaveBeenCalled();
  });

  it('returns a generic error when the database connection fails', async () => {
    mockConnectDB.mockRejectedValue(new Error('private database details'));
    const res = await GET();
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: 'Failed to fetch history' });
    expect(mockFind).not.toHaveBeenCalled();
  });

  it('returns a generic error when constructing the query fails', async () => {
    mockFind.mockImplementationOnce(() => {
      throw new Error('private query details');
    });
    const res = await GET();
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: 'Failed to fetch history' });
  });
});
