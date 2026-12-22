import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import FleetWidget from './FleetWidget';

const mockNodes = [
  {
    _id: 'n1',
    status: 'online',
    tunnelStatus: 'connected',
    lastSeen: new Date().toISOString(),
    pairingVerifiedAt: new Date().toISOString(),
  },
  {
    _id: 'n2',
    status: 'online',
    tunnelStatus: 'connected',
    lastSeen: new Date().toISOString(),
    pairingVerifiedAt: new Date().toISOString(),
  },
  {
    _id: 'n3',
    status: 'offline',
    tunnelStatus: 'disconnected',
    lastSeen: new Date(Date.now() - 5 * 60_000).toISOString(),
    pairingVerifiedAt: new Date().toISOString(),
  },
];

describe('FleetWidget', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ nodes: mockNodes, total: mockNodes.length }),
      })
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders title and link initially (loading state)', async () => {
    await act(async () => {
      render(<FleetWidget />);
    });
    expect(screen.getByText('Fleet Overview')).toBeDefined();
    expect(screen.getByText('View fleet')).toBeDefined();
  });

  it('renders counts after fetch resolves', async () => {
    await act(async () => {
      render(<FleetWidget />);
    });

    await waitFor(() => {
      // Total
      expect(screen.getByText('3')).toBeDefined();
    });

    // Online count (2)
    expect(screen.getByText('2')).toBeDefined();
    // Offline count (1) — also labeled as 1
    const ones = screen.getAllByText('1');
    expect(ones.length).toBeGreaterThan(0);

    // Labels are present
    expect(screen.getByText('Total')).toBeDefined();
    expect(screen.getByText('Online')).toBeDefined();
    expect(screen.getByText('Degraded')).toBeDefined();
    expect(screen.getByText('Offline')).toBeDefined();
  });

  it('uses API computed status when counting nodes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          nodes: [
            {
              _id: 'n1',
              computedStatus: 'online',
              status: 'online',
              tunnelStatus: 'disconnected',
              lastSeen: new Date(Date.now() - 10 * 60_000).toISOString(),
              pairingVerifiedAt: new Date().toISOString(),
            },
          ],
          total: 1,
        }),
      })
    );

    await act(async () => {
      render(<FleetWidget />);
    });

    await waitFor(() => {
      expect(screen.getByText('Total').parentElement).toHaveTextContent('1');
    });

    expect(screen.getByText('Online').parentElement).toHaveTextContent('1');
    expect(screen.getByText('Offline').parentElement).toHaveTextContent('0');
  });

  it('shows error state on fetch failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    );

    await act(async () => {
      render(<FleetWidget />);
    });

    await waitFor(() => {
      expect(screen.getByText(/HTTP 500/)).toBeDefined();
    });
  });

  it('retries once on transient 503 responses before surfacing an error', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ nodes: mockNodes, total: mockNodes.length }),
      });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<FleetWidget />);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Total').parentElement).toHaveTextContent('3');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/fleet/nodes?limit=200',
      expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) })
    );
  });

  it('clears a transient poll error after the next poll succeeds', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
        .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ nodes: mockNodes, total: mockNodes.length }),
        })
    );

    await act(async () => {
      render(<FleetWidget />);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(screen.getByText('HTTP 503')).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(screen.queryByText('HTTP 503')).not.toBeInTheDocument();
    expect(screen.getByText('Total').parentElement).toHaveTextContent('3');
  });

  it('surfaces an error when the fleet payload is malformed or non-JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ nodes: [{ _id: 'n1', status: 'online' }] }),
      })
    );

    const first = render(<FleetWidget />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Received malformed fleet response');
    expect(screen.getByText('Total').parentElement).toHaveTextContent('—');
    first.unmount();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      })
    );

    render(<FleetWidget />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Received malformed fleet response');
    expect(screen.getByText('Total').parentElement).toHaveTextContent('—');
  });

  it('shows a timeout error when the fleet request hangs', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          );
        });
      })
    );

    await act(async () => {
      render(<FleetWidget />);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Fleet request timed out');
    expect(screen.getByText('Total').parentElement).toHaveTextContent('—');
  });

  it('shows placeholder values while initial fetch is pending', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => new Promise(() => {}))
    );

    render(<FleetWidget />);

    expect(screen.getByLabelText('Loading fleet overview')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Total').parentElement).toHaveTextContent('—');
  });

  it('allows retrying after a fetch failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ nodes: mockNodes, total: mockNodes.length }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<FleetWidget />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('HTTP 500');
    expect(screen.getByText('Total').parentElement).toHaveTextContent('—');

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Total').parentElement).toHaveTextContent('3');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('aborts the in-flight request on unmount', () => {
    let capturedSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined;
        return new Promise(() => {});
      })
    );

    const { unmount } = render(<FleetWidget />);
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(false);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});
