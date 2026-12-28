import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { FleetAlertsPanel } from './FleetAlertsPanel';

describe('FleetAlertsPanel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders healthy state when no issues', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/fleet/nodes')) {
          return {
            ok: true,
            json: async () => ({
              nodes: [{ _id: 'n1', name: 'A', slug: 'a', status: 'online' }],
            }),
          };
        }
        if (url.startsWith('/api/fleet/routes')) {
          return {
            ok: true,
            json: async () => ({
              routes: [
                {
                  _id: 'r1',
                  name: 'R',
                  slug: 'r',
                  domain: 'app.example.com',
                  dnsStatus: 'ok',
                  tlsStatus: 'active',
                },
              ],
            }),
          };
        }
        if (url.startsWith('/api/fleet/logs')) {
          return { ok: true, json: async () => ({ events: [] }) };
        }
        return { ok: true, json: async () => ({}) };
      })
    );

    await act(async () => {
      render(<FleetAlertsPanel />);
    });

    await waitFor(() => {
      expect(screen.getByText(/All fleet systems healthy/)).toBeDefined();
    });
  });

  it('derives alerts from degraded nodes, bad routes, error logs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/fleet/nodes')) {
          return {
            ok: true,
            json: async () => ({
              nodes: [
                {
                  _id: 'n1',
                  name: 'A',
                  slug: 'a',
                  status: 'offline',
                  computedStatus: 'offline',
                },
              ],
            }),
          };
        }
        if (url.startsWith('/api/fleet/routes')) {
          return {
            ok: true,
            json: async () => ({
              routes: [
                {
                  _id: 'r1',
                  name: 'R',
                  slug: 'r',
                  domain: 'app.example.com',
                  dnsStatus: 'missing',
                  tlsStatus: 'active',
                },
              ],
            }),
          };
        }
        if (url.startsWith('/api/fleet/logs')) {
          return {
            ok: true,
            json: async () => ({
              events: [
                {
                  _id: 'e1',
                  createdAt: new Date().toISOString(),
                  message: 'boom',
                  eventType: 'fail',
                },
              ],
            }),
          };
        }
        return { ok: true, json: async () => ({}) };
      })
    );

    await act(async () => {
      render(<FleetAlertsPanel />);
    });

    await waitFor(() => {
      expect(screen.getByText(/1 node\(s\) unhealthy/)).toBeDefined();
    });
    expect(screen.getByText(/1 route\(s\) with bad DNS\/TLS/)).toBeDefined();
    expect(screen.getByText(/1 recent error event\(s\)/)).toBeDefined();
  });

  it('shows error alert without healthy message when all endpoints fail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Database unavailable' }),
      }))
    );

    render(<FleetAlertsPanel />);

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('Nodes: Database unavailable');
      expect(alert.textContent).toContain('Routes: Database unavailable');
      expect(alert.textContent).toContain('Logs: Database unavailable');
    });
    expect(screen.queryByText(/All fleet systems healthy/)).toBeNull();
  });

  it('renders available alerts and error banner on partial failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/fleet/nodes')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              nodes: [{ _id: 'n1', name: 'Node A', status: 'error' }],
            }),
          };
        }
        if (url.startsWith('/api/fleet/routes')) {
          return {
            ok: false,
            status: 500,
            json: async () => ({}),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ events: [] }),
        };
      })
    );

    render(<FleetAlertsPanel />);

    await waitFor(() => {
      expect(screen.getByText(/1 node\(s\) unhealthy/)).toBeDefined();
    });
    expect(screen.getByRole('alert').textContent).toContain('Routes: HTTP 500');
  });

  it('reports malformed payload responses without crashing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/fleet/nodes')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ nodes: 'unexpected' }),
          };
        }
        if (url.startsWith('/api/fleet/routes')) {
          return { ok: true, status: 200, json: async () => ({ routes: [] }) };
        }
        return { ok: true, status: 200, json: async () => ({ events: [] }) };
      })
    );

    render(<FleetAlertsPanel />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Malformed nodes response');
    });
    expect(screen.queryByText(/All fleet systems healthy/)).toBeNull();
  });

  it('retries transient 503 responses and supports manual retry recovery', async () => {
    let nodesCalls = 0;
    let shouldFailLogs = true;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/fleet/nodes')) {
          nodesCalls += 1;
          if (nodesCalls === 1) {
            return { ok: false, status: 503, json: async () => ({ error: 'Busy' }) };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              nodes: [{ _id: 'n1', name: 'A', status: 'online' }],
            }),
          };
        }
        if (url.startsWith('/api/fleet/routes')) {
          return { ok: true, status: 200, json: async () => ({ routes: [] }) };
        }
        if (shouldFailLogs) {
          return { ok: false, status: 500, json: async () => ({ error: 'Log store down' }) };
        }
        return { ok: true, status: 200, json: async () => ({ events: [] }) };
      })
    );

    render(<FleetAlertsPanel />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Logs: Log store down');
    });
    expect(nodesCalls).toBe(2);

    shouldFailLogs = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.getByText(/All fleet systems healthy/)).toBeDefined();
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
