import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import LLMWidget from './LLMWidget';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LLMWidget', () => {
  it('summarizes reachable instances and filters by nodeId', async () => {
    const now = Date.now();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify([
          { serverId: 'hub', enabled: true, seen: now - 10_000, error: '', count: 2 },
          { serverId: 'hub', enabled: true, seen: now - 200_000, error: '', count: 1 },
          { serverId: 'node-2', enabled: true, seen: now - 5_000, error: '', count: 4 },
        ]),
        { status: 200 }
      )
    );

    render(<LLMWidget nodeId="hub" />);

    expect(screen.getByText('Checking…')).toBeDefined();
    expect(await screen.findByText('1 / 2 reachable · 3 models')).toBeDefined();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/modules/llm?summary',
      expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) })
    );
  });

  it('shows an empty message when no instances match', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify([]), { status: 200 })
    );

    render(<LLMWidget />);

    expect(await screen.findByText('No instances registered')).toBeDefined();
  });

  it('falls back to unavailable status on malformed payload', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify([{ serverId: 'hub', enabled: 'yes', count: 2 }]), { status: 200 })
    );

    render(<LLMWidget />);

    await waitFor(() => {
      expect(screen.getByText('Status unavailable')).toBeDefined();
    });
  });

  it('retries once after a transient 503 response', async () => {
    const now = Date.now();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ serverId: 'hub', enabled: true, seen: now - 10_000, count: 3 }]),
          { status: 200 }
        )
      );

    render(<LLMWidget />);

    expect(await screen.findByText('1 / 1 reachable · 3 models')).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back to unavailable status on non-JSON response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('not valid json', { status: 200, headers: { 'content-type': 'text/plain' } })
    );

    render(<LLMWidget />);

    await waitFor(() => {
      expect(screen.getByText('Status unavailable')).toBeDefined();
    });
  });

  it('shows timed out status when the request exceeds timeout', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
        const signal = init?.signal as AbortSignal | undefined;
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      });

      render(<LLMWidget />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
        await vi.advanceTimersByTimeAsync(250);
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(screen.getByText('Status timed out')).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts the pending request on unmount', () => {
    let capturedSignal: AbortSignal | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      capturedSignal = init?.signal as AbortSignal | undefined;
      return new Promise(() => {});
    });

    const { unmount } = render(<LLMWidget />);
    unmount();

    expect(capturedSignal?.aborted).toBe(true);
  });
});
