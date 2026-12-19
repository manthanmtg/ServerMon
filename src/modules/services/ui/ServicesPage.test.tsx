import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import ServicesPage from './ServicesPage';
import { ToastProvider } from '@/components/ui/toast';
import { ServicesSnapshot } from '../types';

// Mock Recharts components because they are difficult to test in JSDOM
vi.mock('recharts', async () => {
  const original = await vi.importActual('recharts');
  return {
    ...original,
    LineChart: ({ data }: { data: unknown }) => (
      <div data-testid="history">{JSON.stringify(data)}</div>
    ),
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  };
});

const mockSnapshot: ServicesSnapshot = {
  services: [
    {
      name: 'nginx.service',
      description: 'Nginx HTTP Server',
      loadState: 'loaded',
      activeState: 'active',
      subState: 'running',
      type: 'simple',
      mainPid: 1234,
      cpuPercent: 0.5,
      memoryBytes: 1024 * 1024 * 50,
      memoryPercent: 1.2,
      uptimeSeconds: 3600,
      restartCount: 0,
      enabled: true,
      unitFileState: 'enabled',
      fragmentPath: '/lib/systemd/system/nginx.service',
    },
    {
      name: 'mongodb.service',
      description: 'MongoDB Database',
      loadState: 'loaded',
      activeState: 'inactive',
      subState: 'dead',
      type: 'forking',
      mainPid: 0,
      cpuPercent: 0,
      memoryBytes: 0,
      memoryPercent: 0,
      uptimeSeconds: 0,
      restartCount: 0,
      enabled: false,
      unitFileState: 'disabled',
      fragmentPath: '/lib/systemd/system/mongodb.service',
    },
  ],
  systemdAvailable: true,
  source: 'systemd',
  summary: {
    total: 2,
    running: 1,
    exited: 0,
    failed: 0,
    inactive: 1,
    enabled: 1,
    disabled: 1,
    healthScore: 100,
  },
  timers: [],
  alerts: [],
  history: [],
  timestamp: new Date().toISOString(),
};

const mockFetchResponse = (payload: unknown, init?: Omit<ResponseInit, 'headers'>) =>
  new Response(JSON.stringify(payload), {
    headers: { 'content-type': 'application/json' },
    ...init,
  });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe('ServicesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
      if (url.includes('/api/modules/services/nginx.service/logs')) {
        return Promise.resolve(
          mockFetchResponse({
            logs: [
              {
                timestamp: new Date().toISOString(),
                priority: 'info',
                message: 'Test log',
                unit: 'nginx.service',
              },
            ],
          })
        );
      }
      if (url.endsWith('/api/modules/services')) {
        return Promise.resolve(mockFetchResponse(mockSnapshot));
      }
      if (url.includes('/api/modules/services/') && url.includes('/action')) {
        const body = JSON.parse((options?.body as string) || '{}');
        return Promise.resolve(
          mockFetchResponse({ status: 'ok', message: `Action ${body.action} executed` })
        );
      }
      return Promise.resolve(mockFetchResponse({ status: 'ok', message: 'Action executed' }));
    });
  });

  const renderPage = () =>
    render(
      <ToastProvider>
        <ServicesPage />
      </ToastProvider>
    );

  it('renders loading state initially', async () => {
    vi.mocked(global.fetch).mockImplementation(() => new Promise(() => {})); // Never resolves
    await act(async () => {
      renderPage();
    });
    await waitFor(() => expect(screen.getByTestId('page-skeleton')).toBeDefined());
  });

  it('renders services data', async () => {
    await act(async () => {
      renderPage();
    });
    await screen.findByRole('tabpanel', { name: 'Services' });
    expect(screen.getByText('nginx.service')).toBeDefined();
    expect(screen.getByText('mongodb.service')).toBeDefined();
    expect(screen.getByText('Nginx HTTP Server')).toBeDefined();
    // Use length check for summary stats to avoid ambiguity with footer
    expect(screen.getAllByText('2').length).toBeGreaterThan(0);
  });

  it('filters services by search', async () => {
    await act(async () => {
      renderPage();
    });
    await screen.findByRole('tabpanel', { name: 'Services' });

    const searchInput = screen.getByPlaceholderText('Search services...');
    fireEvent.change(searchInput, { target: { value: 'nginx' } });

    expect(screen.getByText('nginx.service')).toBeDefined();
    expect(screen.queryByText('mongodb.service')).toBeNull();
  });

  it('filters services by state', async () => {
    await act(async () => {
      renderPage();
    });
    await screen.findByRole('tabpanel', { name: 'Services' });

    const filterSelect = screen.getByLabelText(/Filter/i);
    fireEvent.change(filterSelect, { target: { value: 'inactive' } });

    expect(screen.getByText('mongodb.service')).toBeDefined();
    expect(screen.queryByText('nginx.service')).toBeNull();
  });

  it('starts a service', async () => {
    await act(async () => {
      renderPage();
    });
    await waitFor(() => expect(screen.queryByText('mongodb.service')).not.toBeNull());

    const row = screen.getByText('mongodb.service').closest('tr')!;
    const startButton = within(row).getByTitle('Start');
    await act(async () => {
      fireEvent.click(startButton);
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/modules/services/mongodb.service/action'),
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"action":"start"'),
      })
    );
  });

  it('stops a service', async () => {
    await act(async () => {
      renderPage();
    });
    await waitFor(() => expect(screen.queryByText('nginx.service')).not.toBeNull());

    const row = screen.getByText('nginx.service').closest('tr')!;
    const stopButton = within(row).getByTitle('Stop');
    await act(async () => {
      fireEvent.click(stopButton);
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/modules/services/nginx.service/action'),
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"action":"stop"'),
      })
    );
  });

  it('restarts a service', async () => {
    await act(async () => {
      renderPage();
    });
    await waitFor(() => expect(screen.queryByText('nginx.service')).not.toBeNull());

    const row = screen.getByText('nginx.service').closest('tr')!;
    const restartButton = within(row).getByTitle('Restart');
    await act(async () => {
      fireEvent.click(restartButton);
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/modules/services/nginx.service/action'),
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"action":"restart"'),
      })
    );
  });

  it('toggles service enable/disable', async () => {
    await act(async () => {
      renderPage();
    });
    await waitFor(() => expect(screen.queryByText('nginx.service')).not.toBeNull());

    const row = screen.getByText('nginx.service').closest('tr')!;
    const disableButton = within(row).getByTitle('Disable');
    await act(async () => {
      fireEvent.click(disableButton);
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/modules/services/nginx.service/action'),
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"action":"disable"'),
      })
    );
  });

  it('shows service logs when expanded', async () => {
    await act(async () => {
      renderPage();
    });
    await waitFor(() => expect(screen.queryByText('nginx.service')).not.toBeNull());

    const row = screen.getByText('nginx.service').closest('tr')!;
    // Find the expand button (the first button in the first cell)
    const expandButton = within(row).getAllByRole('button')[0];

    await act(async () => {
      fireEvent.click(expandButton);
    });

    const log = await screen.findByRole('log', { name: 'nginx.service service logs' });
    expect(log).toHaveTextContent('Test log');

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/modules/services/nginx.service/logs'),
      expect.anything()
    );
  });

  it('manual refresh works', async () => {
    await act(async () => {
      renderPage();
    });
    await waitFor(() => expect(screen.queryByText('Refresh now')).not.toBeNull());
    const refreshButton = screen.getByText('Refresh now');
    await act(async () => {
      fireEvent.click(refreshButton);
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps the newest snapshot when refresh responses finish out of order', async () => {
    const staleResponse = deferred<Response>();
    const freshResponse = deferred<Response>();
    const staleSnapshot = {
      ...mockSnapshot,
      services: [
        { ...mockSnapshot.services[0], description: 'Stale snapshot' },
        mockSnapshot.services[1],
      ],
    };
    const freshSnapshot = {
      ...mockSnapshot,
      services: [
        { ...mockSnapshot.services[0], description: 'Fresh snapshot' },
        mockSnapshot.services[1],
      ],
    };
    let snapshotRequests = 0;

    vi.mocked(global.fetch).mockImplementation((url) => {
      if (url.toString().endsWith('/api/modules/services')) {
        snapshotRequests += 1;
        if (snapshotRequests === 1) return Promise.resolve(mockFetchResponse(mockSnapshot));
        if (snapshotRequests === 2) return staleResponse.promise;
        return freshResponse.promise;
      }
      return Promise.resolve(mockFetchResponse({ status: 'ok' }));
    });

    await act(async () => {
      renderPage();
    });
    await screen.findByText('Nginx HTTP Server');

    const refreshButton = screen.getByRole('button', { name: 'Refresh now' });
    fireEvent.click(refreshButton);
    fireEvent.click(refreshButton);

    await act(async () => {
      freshResponse.resolve(mockFetchResponse(freshSnapshot));
    });
    expect(await screen.findByText('Fresh snapshot')).toBeDefined();

    await act(async () => {
      staleResponse.resolve(mockFetchResponse(staleSnapshot));
    });
    expect(screen.getByText('Fresh snapshot')).toBeDefined();
    expect(screen.queryByText('Stale snapshot')).toBeNull();
  });

  it('handles empty services list', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        services: [],
        timers: [],
        alerts: [],
        history: [],
        systemdAvailable: true,
        source: 'systemd',
        summary: {
          total: 0,
          running: 0,
          exited: 0,
          failed: 0,
          inactive: 0,
          enabled: 0,
          disabled: 0,
          healthScore: 0,
        },
        timestamp: new Date().toISOString(),
      }),
    });
    await act(async () => {
      renderPage();
    });
    await screen.findByRole('tabpanel', { name: 'Services' });
    expect(screen.getByText(/No services reported by this host/i)).toBeDefined();
  });

  it('handles action failure', async () => {
    vi.mocked(global.fetch).mockImplementation((url) => {
      const urlString = url.toString();
      if (urlString.includes('/action')) {
        return Promise.resolve(mockFetchResponse({ error: 'Action failed' }, { status: 500 }));
      }
      return Promise.resolve(mockFetchResponse(mockSnapshot));
    });

    await act(async () => {
      renderPage();
    });
    await waitFor(() => expect(screen.queryByText('nginx.service')).not.toBeNull());

    const row = screen.getByText('nginx.service').closest('tr')!;
    const restartButton = within(row).getByTitle('Restart');
    await act(async () => {
      fireEvent.click(restartButton);
    });

    await waitFor(() => expect(screen.queryByText(/Action failed/i)).not.toBeNull());
  });

  it('handles logs fetching failure', async () => {
    vi.mocked(global.fetch).mockImplementation((url) => {
      const urlString = url.toString();
      if (urlString.includes('/logs')) {
        return Promise.resolve(mockFetchResponse({ error: 'Logs error' }, { status: 500 }));
      }
      return Promise.resolve(mockFetchResponse(mockSnapshot));
    });

    await act(async () => {
      renderPage();
    });
    await waitFor(() => expect(screen.queryByText('nginx.service')).not.toBeNull());

    const row = screen.getByText('nginx.service').closest('tr')!;
    const expandButton = within(row).getAllByRole('button')[0];

    await act(async () => {
      fireEvent.click(expandButton);
    });

    expect(await screen.findByText('Unable to load service logs.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined();
  });

  it('renders systemd unavailable message', async () => {
    const unavailableSnapshot = { ...mockSnapshot, systemdAvailable: false };
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => unavailableSnapshot,
    });

    await act(async () => {
      renderPage();
    });
    await waitFor(() => expect(screen.queryByText(/daemon connected/i)).toBeNull());
    expect(screen.getByText(/Mock mode/i)).toBeDefined();
  });

  it('shows correct health score color', async () => {
    const poorHealthSnapshot = {
      ...mockSnapshot,
      summary: { ...mockSnapshot.summary, healthScore: 45 },
    };
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => poorHealthSnapshot,
    });

    await act(async () => {
      renderPage();
    });
    await waitFor(() => screen.getByText('45'));
    expect(screen.getByText('45')).toHaveClass('text-destructive');
  });

  it('keeps filters and sort across tabs and refresh interval changes without fetching again', async () => {
    renderPage();
    const input = await screen.findByLabelText('Search services');
    fireEvent.change(input, { target: { value: 'nginx' } });
    fireEvent.change(screen.getByLabelText('Filter services'), { target: { value: 'disabled' } });
    expect(screen.getByText('No services match your filter.')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'cpu' } });
    fireEvent.change(screen.getByLabelText('Auto refresh'), { target: { value: '30000' } });
    const tab = screen.getByRole('tab', { name: 'Services' });
    fireEvent.keyDown(tab, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Alerts' })).toHaveFocus();
    expect(screen.getByText('No active alerts.')).toBeVisible();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(screen.getByText('No timers reported by this host.')).toBeVisible();
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(tab).toHaveFocus();
    expect(screen.getByLabelText('Search services')).toHaveValue('nginx');
    expect(screen.getByLabelText('Filter services')).toHaveValue('disabled');
    expect(screen.getByLabelText('Sort by')).toHaveValue('cpu');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Showing 2 of 2 services')).toBeVisible();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps a successful action distinct from a malformed follow-up snapshot', async () => {
    renderPage();
    const button = await screen.findByRole('button', { name: 'Stop nginx.service' });
    vi.mocked(global.fetch)
      .mockResolvedValueOnce(mockFetchResponse({ message: 'Stopped nginx' }))
      .mockResolvedValueOnce(
        mockFetchResponse({ ...mockSnapshot, history: [{ services: [null] }] })
      );
    fireEvent.click(button);
    expect(await screen.findByText('Stopped nginx')).toBeVisible();
    expect(await screen.findByText(/Refresh failed/)).toBeVisible();
    expect(screen.queryByText('stop failed')).toBeNull();
    expect(screen.getByText('nginx.service')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh now' }));
    await waitFor(() => expect(screen.queryByText(/Refresh failed/)).toBeNull());
  });

  it('keeps CPU lines attached to names when ranks change and leaves missing samples blank', async () => {
    const history = [
      [{ name: 'a', cpuPercent: 5 }],
      [
        { name: 'a', cpuPercent: 4 },
        { name: 'b', cpuPercent: 3 },
      ],
      [
        { name: 'b', cpuPercent: 6 },
        { name: 'a', cpuPercent: 2 },
      ],
    ].map((services) => ({ timestamp: mockSnapshot.timestamp, services }));
    vi.mocked(global.fetch).mockResolvedValueOnce(mockFetchResponse({ ...mockSnapshot, history }));
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Resources' }));
    const points = JSON.parse(screen.getByTestId('history').textContent!);
    expect(points).toMatchObject([{ cpu1: 5 }, { cpu0: 3, cpu1: 4 }, { cpu0: 6, cpu1: 2 }]);
    expect(points[0]).not.toHaveProperty('cpu0');
  });
});
