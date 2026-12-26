import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import OrcaWidget from './OrcaWidget';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('OrcaWidget', () => {
  it('renders a link to Orca when the widget endpoint returns a valid status', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'ready' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<OrcaWidget />);

    const link = await screen.findByRole('link', { name: /Orca/i });
    expect(link).toHaveAttribute('href', '/orca');
    expect(screen.getByText('ready')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/modules/orca?widget=1',
      expect.objectContaining({
        cache: 'no-store',
        signal: expect.any(AbortSignal),
      })
    );
  });

  it('stays hidden when the response fails, rejects, or contains an invalid status', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 123 }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
      })
      .mockRejectedValueOnce(new Error('network error'));
    vi.stubGlobal('fetch', fetchMock);

    const first = render(<OrcaWidget />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(first.container.firstChild).toBeNull();
    first.unmount();

    const second = render(<OrcaWidget />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(second.container.firstChild).toBeNull();
    second.unmount();

    const third = render(<OrcaWidget />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(third.container.firstChild).toBeNull();
  });

  it('aborts the pending request when unmounted', async () => {
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(<OrcaWidget />);
    await waitFor(() => expect(signal).toBeDefined());
    expect(signal?.aborted).toBe(false);

    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('retries once on a transient 503 response and renders status on recovery', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ready' }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<OrcaWidget />);

    const link = await screen.findByRole('link', { name: /Orca/i });
    expect(link).toHaveAttribute('href', '/orca');
    expect(screen.getByText('ready')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('stays hidden when the response returns non-JSON content', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(<OrcaWidget />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(container.firstChild).toBeNull();
  });

  it('stays hidden when the request exceeds the timeout', async () => {
    vi.useFakeTimers();
    try {
      let aborted = false;
      const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      });
      vi.stubGlobal('fetch', fetchMock);

      const { container } = render(<OrcaWidget />);

      await vi.advanceTimersByTimeAsync(5_000);
      expect(aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(250);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(container.firstChild).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
