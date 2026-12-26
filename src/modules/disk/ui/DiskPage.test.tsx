import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import DiskPage, { buildIoHistory } from './DiskPage';
import { ToastProvider } from '@/components/ui/toast';

const mockLatest = {
  timestamp: new Date().toISOString(),
  disks: [
    {
      fs: '/dev/disk1',
      type: 'apfs',
      size: 1000000000,
      used: 800000000,
      available: 200000000,
      use: 80,
      mount: '/',
    },
  ],
  io: { r_sec: 1024, w_sec: 2048, t_sec: 3072, r_wait: 0.1, w_wait: 0.2 },
};

vi.mock('@/lib/MetricsContext', () => ({
  useMetrics: () => ({
    latest: mockLatest,
    history: [mockLatest],
    connected: true,
  }),
}));

vi.mock('@/components/layout/ProShell', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="pro-shell">{children}</div>
  ),
}));

vi.mock('recharts', async () => {
  const actual = await vi.importActual('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  };
});

describe('DiskPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('health'))
        return Promise.resolve({
          ok: true,
          json: async () => ({ layout: [{ name: 'SSD', size: 1000000000 }] }),
        });
      if (url.includes('settings'))
        return Promise.resolve({
          ok: true,
          json: async () => ({ settings: { unitSystem: 'si' } }),
        });
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
  });

  it('renders disk usage', async () => {
    await act(async () => {
      render(
        <ToastProvider>
          <DiskPage />
        </ToastProvider>
      );
    });
    await waitFor(() => expect(screen.getAllByText('80.0%').length).toBeGreaterThan(0));
  });

  it('does not invent SMART results or temperatures for missing readings', async () => {
    render(<DiskPage />);
    expect(await screen.findByText('SSD')).toBeInTheDocument();
    expect(screen.queryByText(/Optimal|Healthy|passed|32°C/i)).toBeNull();
    expect(screen.getByText('Unknown')).toBeInTheDocument();
  });

  it('shows a reported drive failure even when another drive is healthy', async () => {
    vi.mocked(global.fetch).mockImplementation(async (url) =>
      Response.json(
        String(url).includes('health')
          ? {
              layout: [
                { name: 'SSD', size: 100, smartStatus: 'Ok' },
                { name: 'HDD', size: 200, smartStatus: 'Predicted Failure', temperature: 49 },
              ],
            }
          : {}
      )
    );
    render(<DiskPage />);
    expect(await screen.findByText('49°C')).toBeInTheDocument();
    expect(screen.getByText('Predicted Failure')).toBeInTheDocument();
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
  });

  it('renders filesystem table', async () => {
    await act(async () => {
      render(
        <ToastProvider>
          <DiskPage />
        </ToastProvider>
      );
    });
    await waitFor(() => expect(screen.getByText('/')).toBeDefined());
  });

  it('keeps the settings control large enough for mobile taps', async () => {
    await act(async () => {
      render(
        <ToastProvider>
          <DiskPage />
        </ToastProvider>
      );
    });

    const settingsButton = screen.getByRole('button', { name: /disk settings/i });

    expect(settingsButton.className).toContain('min-h-[44px]');
    expect(settingsButton.className).toContain('min-w-[44px]');
  });

  it('shows an error state with retry when disk health fails and recovers on retry', async () => {
    let healthAttempts = 0;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('health')) {
        healthAttempts += 1;
        if (healthAttempts === 1) {
          return Promise.resolve({
            ok: false,
            status: 400,
            json: async () => ({ error: 'SMART daemon unavailable' }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ layout: [{ name: 'NVMe0', size: 1000000000 }] }),
        });
      }
      if (url.includes('settings')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ settings: { unitSystem: 'si' } }),
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });

    await act(async () => {
      render(
        <ToastProvider>
          <DiskPage />
        </ToastProvider>
      );
    });

    await waitFor(() => expect(screen.getByText('Unable to load hardware info')).toBeDefined());
    expect(screen.getByText('SMART daemon unavailable')).toBeDefined();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    });

    await waitFor(() => expect(screen.getByText('NVMe0')).toBeDefined());
  });

  it('retries transient 503 errors on disk health and handles invalid payloads safely', async () => {
    let healthAttempts = 0;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('health')) {
        healthAttempts += 1;
        if (healthAttempts === 1) {
          return Promise.resolve({
            ok: false,
            status: 503,
            json: async () => ({ error: 'Temporary overload' }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ unexpected: true }),
        });
      }
      if (url.includes('settings')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ settings: { unitSystem: 'invalid-unit' } }),
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });

    await act(async () => {
      render(
        <ToastProvider>
          <DiskPage />
        </ToastProvider>
      );
    });

    await waitFor(() =>
      expect(screen.getByText('Unexpected disk health response format')).toBeDefined()
    );
    expect(healthAttempts).toBe(2);
    // Keeps default binary unit system when settings payload is invalid
    expect(screen.getAllByText(/GiB|MiB/i).length).toBeGreaterThan(0);
  });
});

describe('buildIoHistory', () => {
  it('formats valid timestamps using the same local time format and defaults missing io', () => {
    const timestamp = '2026-01-15T12:34:56.000Z';
    const expected = new Intl.DateTimeFormat([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(timestamp));

    const result = buildIoHistory([
      {
        timestamp,
        io: { r_sec: 120, w_sec: 240, t_sec: 360, r_wait: 0.1, w_wait: 0.2 },
      },
      {
        timestamp: 'invalid-date',
        io: null,
      },
    ]);

    expect(result).toEqual([
      { timestamp: expected, read: 120, write: 240 },
      {
        timestamp: new Date('invalid-date').toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        read: 0,
        write: 0,
      },
    ]);
  });
});
