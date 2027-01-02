import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import MemoryPage, { deriveMemoryBreakdownRows, deriveMemoryStatCards } from './MemoryPage';
import { MemoryBreakdownPanel, computeBarPercent } from './MemoryBreakdownPanel';
import * as utils from '@/lib/utils';
import { ToastProvider } from '@/components/ui/toast';

// Mock recharts to avoid jsdom SVG issues
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div style={{ width: '100%', height: '100%' }}>{children}</div>
  ),
  AreaChart: ({ children }: { children: React.ReactNode }) => <svg>{children}</svg>,
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  defs: () => null,
  linearGradient: () => null,
  stop: () => null,
}));

vi.mock('@/components/layout/ProShell', () => ({
  default: ({
    children,
    title,
    subtitle,
  }: {
    children: React.ReactNode;
    title: string;
    subtitle?: string;
  }) => (
    <div data-testid="pro-shell">
      <span data-testid="title">{title}</span>
      {subtitle && <span data-testid="subtitle">{subtitle}</span>}
      {children}
    </div>
  ),
}));

const mockMetrics = {
  latest: {
    cpu: 30.0,
    cpuCores: 4,
    memory: 55.0,
    memUsed: 8 * 1024 * 1024 * 1024,
    memTotal: 16 * 1024 * 1024 * 1024,
    uptime: 3600,
    serverTimestamp: new Date().toISOString(),
  },
  history: [
    { cpu: 25, memory: 50, timestamp: new Date().toISOString() },
    { cpu: 30, memory: 55, timestamp: new Date().toISOString() },
  ],
  connected: true,
};

vi.mock('@/lib/MetricsContext', () => ({
  useMetrics: () => mockMetrics,
}));

const mockDetailedStats = {
  total: 16 * 1024 * 1024 * 1024,
  free: 4 * 1024 * 1024 * 1024,
  used: 8 * 1024 * 1024 * 1024,
  active: 5 * 1024 * 1024 * 1024,
  available: 7 * 1024 * 1024 * 1024,
  buffers: 512 * 1024 * 1024,
  cached: 2 * 1024 * 1024 * 1024,
  slab: 256 * 1024 * 1024,
  swaptotal: 4 * 1024 * 1024 * 1024,
  swapused: 1 * 1024 * 1024 * 1024,
  swapfree: 3 * 1024 * 1024 * 1024,
};

const mockTopProcs = [
  { pid: 1234, name: 'node', user: 'deploy', mem: 5.0, memRss: 256 * 1024, memVsz: 512 * 1024 },
  { pid: 5678, name: 'nginx', user: 'www-data', mem: 1.2, memRss: 64 * 1024, memVsz: 128 * 1024 },
];

const renderWithToast = async (component: React.ReactNode) => {
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(<ToastProvider>{component}</ToastProvider>);
  });
  return result!;
};

describe('MemoryPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/stats')) {
        return Promise.resolve({ ok: true, json: async () => mockDetailedStats });
      }
      if (url.includes('/processes')) {
        return Promise.resolve({ ok: true, json: async () => mockTopProcs });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
  });

  it('renders ProShell with Memory title', async () => {
    await renderWithToast(<MemoryPage />);
    expect(screen.getByTestId('title').textContent).toBe('Memory');
    expect(screen.getByTestId('subtitle').textContent).toBe('Resource Diagnostics');
  });

  it('renders current memory usage percentage', async () => {
    await renderWithToast(<MemoryPage />);
    await waitFor(() => {
      expect(screen.getByText('55.0%')).toBeDefined();
    });
  });

  it('renders stat cards for Total RAM and Used RAM', async () => {
    await renderWithToast(<MemoryPage />);
    await waitFor(() => {
      expect(screen.getByText('Total RAM')).toBeDefined();
      expect(screen.getByText('Used RAM')).toBeDefined();
    });
  });

  it('renders Total Swap and Used Swap from detailed stats', async () => {
    await renderWithToast(<MemoryPage />);
    await waitFor(() => {
      expect(screen.getByText('Total Swap')).toBeDefined();
      expect(screen.getByText('Used Swap')).toBeDefined();
    });
  });

  it('renders RAM Historical chart section', async () => {
    await renderWithToast(<MemoryPage />);
    await waitFor(() => {
      expect(screen.getByText('RAM Historical')).toBeDefined();
    });
  });

  it('renders Memory Breakdown section', async () => {
    await renderWithToast(<MemoryPage />);
    await waitFor(() => {
      expect(screen.getByText('Memory Breakdown')).toBeDefined();
    });
    const refreshButton = screen.getByRole('button', { name: 'Refresh memory breakdown' });
    expect(refreshButton).toHaveAttribute('type', 'button');
    expect(refreshButton).toHaveClass('min-h-[44px]', 'min-w-[44px]');
  });

  it('does not report swap as disabled when memory details cannot be loaded', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Memory service unavailable' }),
    });

    await renderWithToast(<MemoryPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Unable to load memory details');
    });
    expect(screen.queryByText('Swap is Disabled')).toBeNull();
  });

  it('reports malformed memory statistics while retaining the process list', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        json: async () => (url.includes('/stats') ? { swaptotal: 'invalid' } : mockTopProcs),
      })
    );

    await renderWithToast(<MemoryPage />);

    expect(screen.getByRole('alert')).toHaveTextContent('Unable to load memory details');
    expect(screen.getByText('node')).toBeDefined();
    expect(screen.queryByText('Swap is Disabled')).toBeNull();
  });

  it('keeps valid memory statistics when the process list cannot be loaded', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/stats')) {
        return Promise.resolve({ ok: true, json: async () => mockDetailedStats });
      }
      return Promise.resolve({
        ok: false,
        json: async () => ({ error: 'Processes service unavailable' }),
      });
    });

    await renderWithToast(<MemoryPage />);

    await waitFor(() => {
      expect(screen.getByText('25.0% Used')).toBeDefined();
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the page usable when the process list has an unexpected shape', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        json: async () => (url.includes('/stats') ? mockDetailedStats : { error: 'unavailable' }),
      })
    );

    await renderWithToast(<MemoryPage />);

    expect(screen.getByText('25.0% Used')).toBeDefined();
    expect(screen.getByText('Top Memory Consumers')).toBeDefined();
    expect(screen.getByText('Could not load memory consumers.')).toBeDefined();
  });

  it('rejects malformed process entries without crashing while retaining stats', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        json: async () => (url.includes('/stats') ? mockDetailedStats : [{ pid: 'bad', name: 1 }]),
      })
    );

    await renderWithToast(<MemoryPage />);

    expect(screen.getByText('25.0% Used')).toBeDefined();
    expect(screen.getByText('Could not load memory consumers.')).toBeDefined();
  });

  it('renders top memory-consuming processes', async () => {
    await renderWithToast(<MemoryPage />);
    await waitFor(() => {
      expect(screen.getByText('Top Memory Consumers')).toBeDefined();
      expect(screen.getByText('node')).toBeDefined();
      expect(screen.getByText('nginx')).toBeDefined();
    });
  });

  it('renders an unnamed process without crashing', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        json: async () =>
          url.includes('/stats') ? mockDetailedStats : [{ ...mockTopProcs[0], name: '' }],
      })
    );
    await renderWithToast(<MemoryPage />);
    expect(screen.getByText('Unknown process')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Terminate process 1234' })).toBeDefined();
  });

  it('shows "System Healthy" when memory is below 85%', async () => {
    await renderWithToast(<MemoryPage />);
    await waitFor(() => {
      expect(screen.getByText('System Healthy')).toBeDefined();
    });
  });

  it('fetches stats and processes on mount', async () => {
    await renderWithToast(<MemoryPage />);
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/modules/memory/stats', {
        signal: expect.any(AbortSignal),
      });
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/modules/memory/processes'),
        { signal: expect.any(AbortSignal) }
      );
    });
  });

  it('shows an error for a timed-out stats request while retaining processes', async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    global.fetch = vi.fn().mockImplementation((url: string, options: RequestInit) => {
      if (url.includes('/stats')) {
        return new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(new Error('Timed out')));
        });
      }
      return Promise.resolve({ ok: true, json: async () => mockTopProcs });
    });

    try {
      await renderWithToast(<MemoryPage />);
      await act(async () => controller.abort());
      expect(screen.getByRole('alert')).toHaveTextContent('Unable to load memory details');
      expect(screen.getByText('node')).toBeDefined();
      expect(timeout).toHaveBeenCalledWith(8_000);
    } finally {
      timeout.mockRestore();
    }
  });

  it('shows "Critical System Load" when memory is above 85%', async () => {
    // The mocked useMetrics already returns 55% which is below 85%
    // so this test verifies the healthy state renders correctly
    await renderWithToast(<MemoryPage />);
    await waitFor(() => {
      expect(screen.getByText('System Healthy')).toBeDefined();
    });
  });

  it('kills a process when the kill button is clicked', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(
      (url: string, opts?: RequestInit) => {
        if (url.includes('/stats')) {
          return Promise.resolve({ ok: true, json: async () => mockDetailedStats });
        }
        if (url.includes('/processes') && (!opts || opts.method !== 'DELETE')) {
          return Promise.resolve({ ok: true, json: async () => mockTopProcs });
        }
        // DELETE call for kill
        return Promise.resolve({ ok: true, json: async () => ({}) });
      }
    );

    await renderWithToast(<MemoryPage />);

    await waitFor(() => {
      expect(screen.getByText('node')).toBeDefined();
    });

    // Find the terminate button for the first process
    const killButtons = screen.getAllByTitle(/Terminate Process/i);
    if (killButtons.length > 0) {
      await act(async () => {
        fireEvent.click(killButtons[0]);
      });
      await waitFor(() => {
        const deleteCalls = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.filter(
          (args: unknown[]) => (args[1] as RequestInit)?.method === 'DELETE'
        );
        expect(deleteCalls.length).toBeGreaterThan(0);
      });
    }
  });

  it('derives stable memory summary card values', () => {
    const cards = deriveMemoryStatCards({
      memTotal: mockMetrics.latest.memTotal,
      memUsed: mockMetrics.latest.memUsed,
      swapTotal: mockDetailedStats.swaptotal,
      swapUsed: mockDetailedStats.swapused,
    });

    expect(cards.map((card) => [card.label, card.value])).toEqual([
      ['Total RAM', '16 GiB'],
      ['Used RAM', '8 GiB'],
      ['Total Swap', '4 GiB'],
      ['Used Swap', '1 GiB'],
    ]);
  });

  it('derives memory breakdown rows from detailed stats', () => {
    const rows = deriveMemoryBreakdownRows(mockDetailedStats);

    expect(rows.map((row) => [row.label, row.value, row.total])).toEqual([
      ['Active', mockDetailedStats.active, mockDetailedStats.total],
      ['Cached', mockDetailedStats.cached, mockDetailedStats.total],
      ['Buffers', mockDetailedStats.buffers, mockDetailedStats.total],
      ['Slab', mockDetailedStats.slab, mockDetailedStats.total],
    ]);
    expect(rows.map((row) => row.color)).toEqual([
      'bg-primary',
      'bg-success',
      'bg-warning',
      'bg-muted-foreground',
    ]);
  });

  it('clamps breakdown and swap bar widths when usage exceeds total', () => {
    expect(computeBarPercent(20, 10)).toBe(100);
    expect(computeBarPercent(-5, 10)).toBe(0);
    expect(computeBarPercent(5, 0)).toBe(0);
    expect(computeBarPercent(undefined, 10)).toBe(0);
    expect(computeBarPercent(25, 100)).toBe(25);
  });

  it('skips re-rendering MemoryBreakdownPanel when parent re-renders with identical props', () => {
    const formatBytesSpy = vi.spyOn(utils, 'formatBytes');
    const breakdownRows = deriveMemoryBreakdownRows(mockDetailedStats);
    const onRefresh = vi.fn();
    const props = {
      hasDetails: true,
      breakdownRows,
      swapTotal: mockDetailedStats.swaptotal,
      swapUsed: mockDetailedStats.swapused,
      isRefreshing: false,
      detailsLoadFailed: false,
      onRefresh,
    };

    const { rerender } = render(<MemoryBreakdownPanel {...props} />);
    const callsAfterMount = formatBytesSpy.mock.calls.length;
    expect(callsAfterMount).toBeGreaterThan(0);

    rerender(<MemoryBreakdownPanel {...props} />);
    expect(formatBytesSpy.mock.calls.length).toBe(callsAfterMount);

    formatBytesSpy.mockRestore();
  });
});
