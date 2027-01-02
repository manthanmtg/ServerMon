import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import DockerPage, {
  buildIoHistory,
  buildNetworkHistory,
  selectDockerContainer,
} from './DockerPage';
import { ToastProvider } from '@/components/ui/toast';

// Mock TerminalUI to avoid complex terminal dependencies in unit tests
vi.mock('@/modules/terminal/ui/TerminalUI', () => ({
  default: () => <div data-testid="mock-terminal">Terminal</div>,
}));

// Mock Recharts components because they are difficult to test in JSDOM
vi.mock('recharts', async () => {
  const original = await vi.importActual('recharts');
  return {
    ...original,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  };
});

const mockSnapshot = {
  source: 'docker',
  daemonReachable: true,
  daemon: {
    name: 'test-daemon',
    serverVersion: '20.10.7',
    apiVersion: '1.41',
    operatingSystem: 'Ubuntu 20.04.2 LTS',
    architecture: 'x86_64',
    containersRunning: 2,
    containersStopped: 1,
    containersPaused: 0,
    storageDriver: 'overlay2',
  },
  diskUsage: {
    imagesBytes: 1000000,
    containersBytes: 500000,
    volumesBytes: 200000,
    buildCacheBytes: 100000,
    totalBytes: 1800000,
    usedPercent: 45.5,
  },
  containers: [
    {
      id: 'container-1',
      name: 'web-server',
      image: 'nginx:latest',
      state: 'running',
      status: 'Up 2 hours',
      createdAt: new Date().toISOString(),
      ports: ['80:80', '443:443'],
      networks: ['bridge'],
      mounts: [{ source: '/host/path', destination: '/container/path', mode: 'rw', rw: true }],
      env: ['NODE_ENV=production'],
      restartCount: 0,
      cpuPercent: 5.5,
      memoryPercent: 12.0,
      memoryUsageBytes: 128000000,
      memoryLimitBytes: 1024000000,
      blockReadBytes: 1024,
      blockWriteBytes: 2048,
      networkInBytes: 512,
      networkOutBytes: 256,
    },
    {
      id: 'container-2',
      name: 'db-server',
      image: 'postgres:13',
      state: 'exited',
      status: 'Exited (0) 5 minutes ago',
      createdAt: new Date(Date.now() - 3600000).toISOString(),
      ports: ['5432:5432'],
      networks: ['bridge'],
      mounts: [],
      env: [],
      restartCount: 1,
      cpuPercent: 0,
      memoryPercent: 0,
      memoryUsageBytes: 0,
      memoryLimitBytes: 1024000000,
      blockReadBytes: 0,
      blockWriteBytes: 0,
      networkInBytes: 0,
      networkOutBytes: 0,
    },
  ],
  images: [
    {
      id: 'image-1',
      repository: 'nginx',
      tag: 'latest',
      sizeBytes: 1000000,
      createdAt: new Date().toISOString(),
      containersUsing: 1,
    },
  ],
  volumes: [
    {
      name: 'db-data',
      driver: 'local',
      mountpoint: '/var/lib/docker/volumes/db-data/_data',
      scope: 'local',
    },
  ],
  networks: [{ id: 'net-1', name: 'bridge', driver: 'bridge', scope: 'local' }],
  events: [
    {
      id: 'event-1',
      time: new Date().toISOString(),
      action: 'start',
      type: 'container',
      actor: 'container-1',
      attributes: {},
    },
  ],
  alerts: [
    {
      id: 'alert-1',
      severity: 'warning',
      title: 'High CPU',
      message: 'Container web-server is using 90% CPU',
      source: 'docker',
      active: true,
      firstSeenAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    },
  ],
  history: [
    {
      timestamp: new Date().toISOString(),
      containers: [
        {
          id: 'container-1',
          name: 'web-server',
          cpuPercent: 5.5,
          memoryPercent: 12.0,
          blockReadBytes: 1024,
          blockWriteBytes: 2048,
          networkInBytes: 512,
          networkOutBytes: 256,
        },
      ],
    },
  ],
  timestamp: new Date().toISOString(),
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe('DockerPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve({
        ok: true,
        json: async () => mockSnapshot,
      })
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const renderPage = async () => {
    let result: ReturnType<typeof render>;
    await act(async () => {
      result = render(
        <ToastProvider>
          <DockerPage />
        </ToastProvider>
      );
    });
    return result!;
  };

  it('selects the requested container or falls back to the first container', () => {
    expect(selectDockerContainer(mockSnapshot.containers, 'container-2')?.name).toBe('db-server');
    expect(selectDockerContainer(mockSnapshot.containers, 'missing')?.name).toBe('web-server');
    expect(selectDockerContainer([], 'missing')).toBeNull();
  });

  it('builds io history using cached time formatting and handles missing/invalid samples', () => {
    const sampleTimestamp = '2026-12-27T11:05:30.000Z';
    const expectedTimestamp = new Intl.DateTimeFormat([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(sampleTimestamp));

    const result = buildIoHistory(
      [
        {
          timestamp: sampleTimestamp,
          containers: mockSnapshot.history[0].containers,
        },
        {
          timestamp: 'invalid-date',
          containers: [],
        },
      ],
      'container-1'
    );

    expect(result).toEqual([
      { timestamp: expectedTimestamp, read: 1024, write: 2048 },
      { timestamp: 'Invalid Date', read: 0, write: 0 },
    ]);
  });

  it('builds network history for top 4 containers with cached formatting and first-match parity', () => {
    const sampleTimestamp = '2026-12-27T11:05:30.000Z';
    const expectedTimestamp = new Intl.DateTimeFormat([], {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(sampleTimestamp));

    const result = buildNetworkHistory(mockSnapshot.containers, [
      {
        timestamp: sampleTimestamp,
        containers: [
          ...mockSnapshot.history[0].containers,
          {
            ...mockSnapshot.history[0].containers[0],
            networkInBytes: 9999,
            networkOutBytes: 9999,
          },
        ],
      },
      {
        timestamp: 'invalid-date',
        containers: [],
      },
    ]);

    expect(result).toEqual([
      {
        timestamp: expectedTimestamp,
        c0: 768,
        n0: 'web-server',
        n1: 'db-server',
      },
      {
        timestamp: 'Invalid Date',
        n0: 'web-server',
        n1: 'db-server',
      },
    ]);
  });

  it('renders loading state initially', async () => {
    let resolveFetch: (value: Response) => void;
    global.fetch = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = (value) => resolve(value);
        })
    );

    await act(async () => {
      render(
        <ToastProvider>
          <DockerPage />
        </ToastProvider>
      );
    });

    await waitFor(() => expect(screen.getByTestId('skeleton-card-0')).toBeDefined());

    await act(async () => {
      resolveFetch({ ok: true, json: async () => mockSnapshot } as Response);
    });

    await waitFor(() => expect(screen.queryByTestId('page-skeleton')).toBeNull(), {
      timeout: 5000,
    });
  });

  it('renders daemon status and source', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('test-daemon'));
    expect(screen.getByText('Daemon connected')).toBeDefined();
    expect(screen.getByText('Source: docker')).toBeDefined();
  });

  const switchView = (name: string) =>
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Docker views' })).getByRole('button', { name })
    );

  it('filters the inventory by status and search, then clears both', async () => {
    await renderPage();
    const table = within(screen.getByTestId('docker-containers-table'));
    fireEvent.click(table.getByRole('button', { name: /Stopped/ }));
    expect(table.getByText('db-server')).toBeVisible();
    expect(table.queryByText('web-server')).toBeNull();
    fireEvent.change(table.getByRole('searchbox'), { target: { value: 'nginx' } });
    expect(table.getByText('No matching containers')).toBeVisible();
    fireEvent.click(table.getByText('Clear filters'));
    expect(table.getByText('web-server')).toBeVisible();
    expect(table.getByText('db-server')).toBeVisible();
  });

  it('keeps disk usage visible without drawing empty graphs or opening a terminal', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ ...mockSnapshot, containers: [], history: [] }))
    );
    await renderPage();
    expect(screen.getByText('No containers on this host')).toBeVisible();
    expect(screen.getByTestId('docker-disk-chart')).toBeVisible();
    expect(screen.queryByTestId('docker-terminal')).toBeNull();
    switchView('Metrics');
    expect(screen.getByText(/Metrics will appear/)).toBeVisible();
    expect(screen.queryByTestId('docker-io-chart')).toBeNull();
  });

  it('renders containers table with correct data', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('test-daemon'));

    const tableContainer = screen.getByTestId('docker-containers-table');
    expect(within(tableContainer).getByText('web-server')).toBeDefined();
    expect(within(tableContainer).getByText('nginx:latest')).toBeDefined();
    expect(within(tableContainer).getByText('db-server')).toBeDefined();
    expect(within(tableContainer).getByText('postgres:13')).toBeDefined();
  });

  it('expands container row to show details', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('test-daemon'));

    const tableContainer = screen.getByTestId('docker-containers-table');
    const expandButton = within(tableContainer).getByRole('button', {
      name: /Expand details for web-server/i,
    });
    await act(async () => {
      fireEvent.click(expandButton);
    });

    expect(screen.getByRole('heading', { name: /Live metrics/i })).toBeDefined();
    expect(screen.getByText(/CPU usage/i)).toBeDefined();
    expect(screen.getByText(/^5\.5%$/)).toBeDefined();
    expect(screen.getByText(/Memory %/i)).toBeDefined();
    expect(screen.getByText(/^12\.0%$/)).toBeDefined();
    expect(screen.getByText('NODE_ENV=production')).toBeDefined();
  });

  it('switches between Image/Volumes/Networks tabs', async () => {
    await renderPage();
    switchView('Assets');
    const assets = await waitFor(() => screen.getByTestId('docker-assets'));

    // Default is images
    expect(screen.getByTestId('docker-images-table')).toBeDefined();
    const imagesTab = within(assets).getByRole('button', { name: /^images$/i });
    const volumesTab = within(assets).getByRole('button', { name: /volumes/i });
    const networksTab = within(assets).getByRole('button', { name: /networks/i });
    expect(imagesTab.className).toContain('min-h-[44px]');
    expect(imagesTab).toHaveAttribute('aria-pressed', 'true');
    expect(volumesTab).toHaveAttribute('aria-pressed', 'false');

    // Switch to volumes
    await act(async () => {
      fireEvent.click(volumesTab);
    });
    const volumesTable = screen.getByTestId('docker-volumes-table');
    expect(volumesTable).toBeDefined();
    expect(volumesTab).toHaveAttribute('aria-pressed', 'true');
    expect(imagesTab).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('db-data')).toBeDefined();
    expect(
      within(volumesTable).getByRole('button', { name: 'Delete volume db-data' })
    ).toBeInTheDocument();

    // Switch to networks
    await act(async () => {
      fireEvent.click(networksTab);
    });
    await waitFor(() => screen.getByTestId('docker-networks-table'));
    const networksTable = screen.getByTestId('docker-networks-table');
    expect(networksTab).toHaveAttribute('aria-pressed', 'true');
    expect(within(networksTable).getAllByText('bridge').length).toBeGreaterThan(0);
  });

  it('triggers container action: stop', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('test-daemon'));

    const tableContainer = screen.getByTestId('docker-containers-table');
    const stopButton = within(tableContainer).getAllByRole('button', { name: 'Stop' })[0];
    await act(async () => {
      fireEvent.click(stopButton);
    });

    switchView('Terminal');
    expect(await screen.findByText('docker ps -a')).toBeVisible();
    expect(screen.queryByText('docker stop web-server')).toBeNull();

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/docker/container-1/action',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'stop' }),
      })
    );
  });

  it('triggers container action: restart', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('test-daemon'));

    const tableContainer = screen.getByTestId('docker-containers-table');
    const restartButton = within(tableContainer).getAllByRole('button', { name: /Restart/i })[0];
    await act(async () => {
      fireEvent.click(restartButton);
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/docker/container-1/action',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'restart' }),
      })
    );
  });

  it('requires an in-app confirmation before removing a container', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('test-daemon'));

    const tableContainer = screen.getByTestId('docker-containers-table');
    const removeButton = within(tableContainer).getByRole('button', {
      name: 'Remove container web-server',
    });

    await act(async () => {
      fireEvent.click(removeButton);
    });

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Remove container web-server?');
    expect(global.fetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove container' }));
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/docker/container-1/action',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'remove' }),
      })
    );
  });

  it('leaves a container untouched when its removal is cancelled', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('test-daemon'));

    const tableContainer = screen.getByTestId('docker-containers-table');
    await act(async () => {
      fireEvent.click(
        within(tableContainer).getByRole('button', { name: 'Remove container web-server' })
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Keep container' }));
    });

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('triggers container logs and exec commands', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('test-daemon'));

    const containersTable = screen.getByTestId('docker-containers-table');
    const logsButton = within(containersTable).getAllByRole('button', { name: 'Logs' })[0];
    const execButton = within(containersTable).getAllByRole('button', { name: 'Exec' })[0];

    await act(async () => {
      fireEvent.click(logsButton);
    });
    expect(await screen.findByText('docker logs -f web-server')).toBeVisible();
    switchView('Containers');

    await act(async () => {
      fireEvent.click(execButton);
    });
    expect(screen.getByText('docker exec -it web-server sh')).toBeDefined();
  });

  it('triggers container action: start', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('test-daemon'));

    const containersTable = await waitFor(() => screen.getByTestId('docker-containers-table'));
    const container2Row = within(containersTable).getByText('db-server').closest('tr')!;
    const startButton = within(container2Row).getByRole('button', { name: 'Start' });
    await act(async () => {
      fireEvent.click(startButton);
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/docker/container-2/action',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'start' }),
      })
    );
  });

  it('does not remove an asset until its confirmation is accepted', async () => {
    await renderPage();
    switchView('Assets');
    await waitFor(() => screen.getByTestId('docker-images-table'));

    const imageTable = screen.getByTestId('docker-images-table');
    const deleteButton = within(imageTable).getByRole('button', { name: 'Delete image nginx' });
    await act(async () => {
      fireEvent.click(deleteButton);
    });

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Remove image nginx:latest?');
    expect(global.fetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove image' }));
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/docker/images/image-1',
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('renders charts containers', async () => {
    await renderPage();
    switchView('Metrics');
    await waitFor(() => screen.getByTestId('docker-resource-chart'));
    expect(screen.getByTestId('docker-disk-chart')).toBeDefined();
    expect(await screen.findByTestId('docker-io-chart')).toBeDefined();
    expect(screen.getByTestId('docker-network-chart')).toBeDefined();
  });

  it('renders alerts and events', async () => {
    await renderPage();
    await waitFor(() => screen.getByTestId('docker-alerts'));
    expect(screen.getByText('High CPU')).toBeDefined();
    expect(screen.getByTestId('docker-events')).toBeDefined();
    const eventsSection = screen.getByTestId('docker-events');
    expect(within(eventsSection).getByText('container-1')).toBeDefined();
  });

  it('manual refresh works', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('Refresh now'));
    const refreshButton = screen.getByText('Refresh now');
    await act(async () => {
      fireEvent.click(refreshButton);
    });
    expect(global.fetch).toHaveBeenCalledTimes(2); // Initial + Manual
  });

  it('keeps the newest snapshot when refresh responses finish out of order', async () => {
    const staleResponse = deferred<Response>();
    const freshResponse = deferred<Response>();
    const staleSnapshot = {
      ...mockSnapshot,
      containers: [{ ...mockSnapshot.containers[0], name: 'stale-container' }],
    };
    const freshSnapshot = {
      ...mockSnapshot,
      containers: [{ ...mockSnapshot.containers[0], name: 'fresh-container' }],
    };
    let snapshotRequests = 0;

    vi.mocked(global.fetch).mockImplementation(() => {
      snapshotRequests += 1;
      if (snapshotRequests === 1) {
        return Promise.resolve({ ok: true, json: async () => mockSnapshot } as Response);
      }
      if (snapshotRequests === 2) return staleResponse.promise;
      return freshResponse.promise;
    });

    await renderPage();
    await screen.findByTestId('docker-containers-table');

    const refreshButton = screen.getByRole('button', { name: 'Refresh now' });
    fireEvent.click(refreshButton);
    fireEvent.click(refreshButton);
    const containersTable = screen.getByTestId('docker-containers-table');

    await act(async () => {
      freshResponse.resolve({ ok: true, json: async () => freshSnapshot } as Response);
    });
    expect(await within(containersTable).findByText('fresh-container')).toBeInTheDocument();

    await act(async () => {
      staleResponse.resolve({ ok: true, json: async () => staleSnapshot } as Response);
    });
    expect(within(containersTable).getByText('fresh-container')).toBeInTheDocument();
    expect(within(containersTable).queryByText('stale-container')).toBeNull();
  });

  it('ignores a stale refresh failure after a newer refresh succeeds', async () => {
    const staleResponse = deferred<Response>();
    let requests = 0;
    vi.mocked(global.fetch).mockImplementation(() => {
      requests += 1;
      if (requests === 2) return staleResponse.promise;
      return Promise.resolve({ ok: true, json: async () => mockSnapshot } as Response);
    });

    await renderPage();
    await screen.findByTestId('docker-containers-table');
    const refreshButton = screen.getByRole('button', { name: 'Refresh now' });
    fireEvent.click(refreshButton);
    fireEvent.click(refreshButton);
    await act(async () => {
      staleResponse.resolve({
        ok: false,
        json: async () => ({ error: 'Old request failed' }),
      } as Response);
    });
    expect(screen.queryByText('Old request failed')).not.toBeInTheDocument();
    expect(screen.queryByText('Docker snapshot failed')).not.toBeInTheDocument();
  });

  it('terminal presets change command', async () => {
    await renderPage();
    switchView('Terminal');
    await waitFor(() => screen.getByText('Embedded Docker terminal'));
    const terminalCard = screen.getByTestId('docker-terminal');

    fireEvent.click(within(terminalCard).getByText('Images'));
    expect(screen.getByText('docker images')).toBeDefined();

    fireEvent.click(within(terminalCard).getByText('Compose'));
    expect(screen.getByText('docker compose ps')).toBeDefined();

    fireEvent.click(within(terminalCard).getByText('Containers'));
    expect(screen.getByText('docker ps -a')).toBeDefined();

    fireEvent.click(within(terminalCard).getByText('CRI'));
    expect(screen.getByText('crictl ps -a')).toBeDefined();
  });

  it('keeps terminal preset buttons large enough on mobile', async () => {
    await renderPage();
    switchView('Terminal');
    await waitFor(() => screen.getByText('Embedded Docker terminal'));
    const terminalCard = screen.getByTestId('docker-terminal');

    for (const label of ['Containers', 'Images', 'Compose', 'CRI']) {
      const presetButton = within(terminalCard).getByRole('button', { name: label });
      expect(presetButton).toHaveClass('h-11');
      expect(presetButton).toHaveClass('sm:h-8');
    }
  });

  it('handles fetch error gracefully', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'API Error' }),
    });

    await renderPage();
    await waitFor(() => screen.queryByTestId('page-skeleton') === null);
  });

  it('aborts the initial snapshot request when it hangs', async () => {
    vi.useFakeTimers();
    const requestSignals: AbortSignal[] = [];

    global.fetch = vi.fn().mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal ?? undefined;
      if (signal) {
        requestSignals.push(signal);
      }

      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new DOMException('Request aborted', 'AbortError'));
        });
      });
    });

    await act(async () => {
      render(
        <ToastProvider>
          <DockerPage />
        </ToastProvider>
      );
    });

    const initialSignal = requestSignals[0];
    expect(initialSignal).toBeDefined();
    expect(initialSignal.aborted).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });

    expect(initialSignal.aborted).toBe(true);
    expect(screen.queryByTestId('page-skeleton')).toBeNull();
  });

  it('changes container for IO chart', async () => {
    await renderPage();
    switchView('Metrics');
    await waitFor(() => screen.getByTestId('docker-io-chart'));

    const chartCard = screen.getByTestId('docker-io-chart');
    const select = within(chartCard).getByRole('combobox');
    await act(async () => {
      fireEvent.change(select, { target: { value: 'container-2' } });
    });
    expect(select).toHaveValue('container-2');
  });

  describe('Polling', () => {
    it('automatically polls for updates', async () => {
      vi.useFakeTimers();
      render(
        <ToastProvider>
          <DockerPage />
        </ToastProvider>
      );

      // Initial fetch and loading finish
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      vi.mocked(global.fetch).mockClear();

      // Advance 5 seconds for polling
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5010);
      });
      expect(global.fetch).toHaveBeenCalled();
    });

    it('changes polling frequency', async () => {
      vi.useFakeTimers();
      render(
        <ToastProvider>
          <DockerPage />
        </ToastProvider>
      );

      // Initial fetch and loading finish
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      vi.mocked(global.fetch).mockClear();

      const refreshSelect = screen.getByRole('combobox', { name: /^Refresh$/i });
      fireEvent.change(refreshSelect, { target: { value: '2000' } });

      // Advance 2 seconds for new polling interval
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2010);
      });
      expect(global.fetch).toHaveBeenCalled();
    });
  });
});
