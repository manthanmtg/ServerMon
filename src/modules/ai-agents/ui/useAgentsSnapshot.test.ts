import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAgentsSnapshot } from './useAgentsSnapshot';
import type { AgentsSnapshot } from '../types';

const mockSnapshot: AgentsSnapshot = {
  summary: { total: 1, running: 1, idle: 0, waiting: 0, error: 0, completed: 0 },
  sessions: [],
  pastSessions: [],
  tools: [],
  timestamp: '2026-12-14T05:00:00.000Z',
};

describe('useAgentsSnapshot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('loads snapshot on mount and clears loading state', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockSnapshot,
    });

    const { result } = renderHook(() => useAgentsSnapshot({ pollIntervalMs: 15000 }));

    await act(async () => {
      await Promise.resolve();
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(result.current.loading).toBe(false);
    expect(result.current.refreshing).toBe(false);
    expect(result.current.snapshot).toEqual(mockSnapshot);
  });

  it('retries once on transient 503 and resolves when the retry succeeds', async () => {
    vi.useFakeTimers();
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => mockSnapshot });

    const onError = vi.fn();
    const { result } = renderHook(() => useAgentsSnapshot({ pollIntervalMs: 15000, onError }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.snapshot).toEqual(mockSnapshot);
    expect(result.current.loading).toBe(false);
  });

  it('invokes onError when response JSON is invalid', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
    });

    const onError = vi.fn();
    const { result } = renderHook(() => useAgentsSnapshot({ pollIntervalMs: 15000, onError }));

    await act(async () => {
      await Promise.resolve();
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(result.current.loading).toBe(false);
  });

  it('reports timeout errors via onError after retry exhaustion', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const onError = vi.fn();
    const { result } = renderHook(() => useAgentsSnapshot({ pollIntervalMs: 60000, onError }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(17000);
    });

    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(1);
    expect((onError.mock.calls[0][0] as Error).message).toContain('timed out');
    expect(result.current.loading).toBe(false);
  });

  it('does not invoke onError when aborted on unmount', async () => {
    global.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const onError = vi.fn();
    const { unmount } = renderHook(() => useAgentsSnapshot({ pollIntervalMs: 15000, onError }));

    unmount();

    await act(async () => {
      await Promise.resolve();
    });

    expect(onError).not.toHaveBeenCalled();
  });

  it('supports manual refresh and updates refreshing flag', async () => {
    let resolveFetch!: (value: Response) => void;
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => mockSnapshot })
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          })
      );

    const { result } = renderHook(() => useAgentsSnapshot({ pollIntervalMs: 15000 }));

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      result.current.refresh();
    });

    expect(result.current.refreshing).toBe(true);

    await act(async () => {
      resolveFetch({ ok: true, json: async () => mockSnapshot } as Response);
      await Promise.resolve();
    });

    expect(result.current.refreshing).toBe(false);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});
