import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { NodeLogsView } from './NodeLogsView';

const mockEvents = [
  {
    _id: 'e1',
    createdAt: new Date('2024-01-01T12:00:00Z').toISOString(),
    service: 'frpc',
    level: 'info',
    eventType: 'proxy_registered',
    message: 'Proxy registered successfully',
  },
  {
    _id: 'e2',
    createdAt: new Date('2024-01-01T12:01:00Z').toISOString(),
    service: 'nginx',
    level: 'error',
    eventType: 'reload_failed',
    message: 'nginx reload failed',
  },
];

describe('NodeLogsView', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('shows spinner then renders log rows', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ events: mockEvents, nextCursor: null }),
      })
    );

    await act(async () => {
      render(<NodeLogsView nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText('proxy_registered')).toBeDefined();
    });
    expect(screen.getByText('reload_failed')).toBeDefined();
    expect(screen.getByText('Proxy registered successfully')).toBeDefined();
    expect(screen.getByText('nginx reload failed')).toBeDefined();
    // service names also appear in the service dropdown (as <option>),
    // so expect at least one occurrence of each
    expect(screen.getAllByText('frpc').length).toBeGreaterThan(0);
    expect(screen.getAllByText('nginx').length).toBeGreaterThan(0);
  });

  it('shows empty state when no events', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ events: [], nextCursor: null }),
      })
    );

    await act(async () => {
      render(<NodeLogsView nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText(/No log events/)).toBeDefined();
    });
  });

  it('applies level and service filters to fetch URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ events: [], nextCursor: null }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeLogsView nodeId="n1" />);
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });
    fetchMock.mockClear();

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Filter level'), {
        target: { value: 'error' },
      });
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Filter service'), {
        target: { value: 'nginx' },
      });
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Filter event type'), {
        target: { value: 'reload' },
      });
    });

    await waitFor(() => {
      const calledWith = fetchMock.mock.calls
        .map((c) => String(c[0]))
        .find(
          (u) =>
            u.includes('level=error') &&
            u.includes('service=nginx') &&
            u.includes('eventType=reload')
        );
      expect(calledWith).toBeDefined();
    });
  });

  it('reuses Intl.DateTimeFormat and skips reparsing when polled events are unchanged', async () => {
    vi.useFakeTimers();
    let responseEvents = mockEvents;
    const fetchMock = vi.fn().mockImplementation(async () => ({
      ok: true,
      json: async () => ({ events: responseEvents, nextCursor: null }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const toLocaleSpy = vi.spyOn(Date.prototype, 'toLocaleTimeString');
    const getTimeSpy = vi.spyOn(Date.prototype, 'getTime');

    try {
      await act(async () => {
        render(<NodeLogsView nodeId="n1" />);
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByText('proxy_registered')).toBeDefined();
      expect(toLocaleSpy).not.toHaveBeenCalled();
      expect(getTimeSpy).toHaveBeenCalledTimes(mockEvents.length);

      getTimeSpy.mockClear();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(getTimeSpy).not.toHaveBeenCalled();

      responseEvents = [
        ...mockEvents,
        {
          _id: 'e3',
          createdAt: new Date('2024-01-01T12:02:00Z').toISOString(),
          service: 'frpc',
          level: 'warn',
          eventType: 'tunnel_retry',
          message: 'Retrying tunnel connection',
        },
      ];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(screen.getByText('tunnel_retry')).toBeDefined();
      expect(getTimeSpy).toHaveBeenCalledTimes(responseEvents.length);
    } finally {
      toLocaleSpy.mockRestore();
      getTimeSpy.mockRestore();
    }
  });

  it('handles invalid createdAt values without throwing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          events: [
            {
              _id: 'bad-date',
              createdAt: 'not-a-date',
              service: 'frpc',
              level: 'info',
              eventType: 'invalid_ts',
              message: 'Event with invalid timestamp',
            },
          ],
          nextCursor: null,
        }),
      })
    );

    await act(async () => {
      render(<NodeLogsView nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText('invalid_ts')).toBeDefined();
    });
    expect(screen.getByText(/Invalid Date/)).toBeDefined();
  });

  it('retries transient 503 responses and renders events on recovery', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Service unavailable' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ events: mockEvents, nextCursor: null }),
      });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeLogsView nodeId="n1" />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText('proxy_registered')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('surfaces server error details without an infinite spinner and retries on click', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Database offline' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ events: mockEvents, nextCursor: null }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(<NodeLogsView nodeId="n1" />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Database offline');
    });
    expect(container.querySelector('.animate-spin')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.getByText('proxy_registered')).toBeDefined();
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('rejects malformed logs payloads with a clear error message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ events: [{ _id: 'broken' }] }),
      })
    );

    render(<NodeLogsView nodeId="n1" />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Malformed logs response');
    });
  });

  it('aborts in-flight requests on unmount and times out stalled requests', async () => {
    vi.useFakeTimers();
    let capturedSignal: AbortSignal | undefined;
    const fetchMock = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true }
        );
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(<NodeLogsView nodeId="n1" />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Retry fires after 500ms and times out again after 10s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_500);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert').textContent).toContain('Request timed out after 10000ms');

    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});
