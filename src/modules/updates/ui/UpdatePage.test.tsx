import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import UpdatePage from './UpdatePage';
import { ToastProvider } from '@/components/ui/toast';

// Mock Recharts to avoid issues in JSDOM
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
}));

// Mock ConfirmationModal
vi.mock('@/components/ui/ConfirmationModal', () => ({
  default: ({
    isOpen,
    onConfirm,
    onCancel,
    title,
  }: {
    isOpen: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    title: string;
  }) =>
    isOpen ? (
      <div data-testid="confirmation-modal">
        <span>{title}</span>
        <button onClick={onConfirm}>Confirm</button>
        <button onClick={onCancel}>Cancel</button>
      </div>
    ) : null,
}));

const mockSnapshot = {
  osName: 'Ubuntu',
  osVersion: '22.04 LTS',
  lastCheck: new Date().toISOString(),
  pendingRestart: true,
  restartRequiredBy: ['linux-image-generic'],
  counts: {
    security: 3,
    regular: 10,
    optional: 2,
    language: 5,
  },
  updates: [
    {
      name: 'linux-image-generic',
      currentVersion: '5.15.0-50',
      newVersion: '5.15.0-51',
      manager: 'apt',
      repository: 'main',
      severity: 'critical',
    },
    {
      name: 'nginx',
      currentVersion: '1.18.0',
      newVersion: '1.20.0',
      manager: 'apt',
      repository: 'universe',
      severity: 'high',
    },
  ],
  history: [{ timestamp: new Date().toISOString(), count: 5, success: true }],
};

const mockRunHistory = { runs: [] };
describe('UpdatePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/modules/updates/run') {
        return Promise.resolve({
          ok: true,
          json: async () => mockRunHistory,
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockSnapshot,
      } as Response);
    });
  });

  const renderPage = async () => {
    let result: ReturnType<typeof render>;
    await act(async () => {
      result = render(
        <ToastProvider>
          <UpdatePage />
        </ToastProvider>
      );
    });
    return result!;
  };

  it('renders loading state initially', async () => {
    global.fetch = vi.fn().mockImplementation(() => new Promise<Response>(() => {}));

    render(
      <ToastProvider>
        <UpdatePage />
      </ToastProvider>
    );

    expect(screen.getByText('Loading updates...')).toBeDefined();
  });

  it('renders snapshot data correctly', async () => {
    await renderPage();

    expect(screen.getByText('2 updates available')).toBeVisible();
    expect(screen.getByText(/Ubuntu 22.04 LTS/i)).toBeDefined();

    // Check status cards
    expect(screen.getByText('3')).toBeDefined(); // Security
    expect(screen.getByText('10')).toBeDefined(); // Regular
    expect(screen.getByText('5')).toBeDefined(); // Language
    expect(screen.getByText('Reboot required')).toBeDefined(); // Reboot Required

    // Check updates table
    expect(screen.getByText('linux-image-generic')).toBeDefined();
    expect(screen.getByText('nginx')).toBeDefined();
    expect(screen.getByText('critical')).toBeDefined();
    expect(screen.getByText('high')).toBeDefined();
  });

  it('handles "Check for Updates" button click', async () => {
    await renderPage();
    const checkButton = screen.getByText('Check for Updates');

    await act(async () => {
      fireEvent.click(checkButton);
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/updates',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ force: true }),
      })
    );
  });

  it('distinguishes unavailable history from an empty history', async () => {
    vi.mocked(global.fetch).mockImplementation(async (url) =>
      String(url).endsWith('/run')
        ? Response.json({}, { status: 500 })
        : Response.json(mockSnapshot)
    );
    await renderPage();
    expect(screen.getByText('Update history unavailable')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(await screen.findByText('Update history unavailable')).toBeVisible();
    expect(screen.queryByText('No update runs recorded yet')).toBeNull();
  });

  it('announces the history panel expanded state', async () => {
    await renderPage();
    const historyButton = screen.getByRole('button', { name: 'History' });

    expect(historyButton.getAttribute('aria-expanded')).toBe('false');
    expect(historyButton.getAttribute('aria-controls')).toBe('update-run-history');

    await act(async () => {
      fireEvent.click(historyButton);
    });

    expect(historyButton.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('update-run-history').id).toBe('update-run-history');
  });

  it('opens confirmation modal when "Update All" is clicked', async () => {
    await renderPage();

    const updateButtons = screen.getAllByText('Update All');
    expect(updateButtons.length).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.click(updateButtons[0]);
    });

    expect(screen.getByTestId('confirmation-modal')).toBeDefined();
    expect(screen.getByText('Install System Updates')).toBeDefined();
  });

  it('triggers update when confirmation is accepted', async () => {
    global.fetch = vi.fn().mockImplementation((url: string, opts?: RequestInit) => {
      if (url === '/api/modules/updates/run' && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, runId: 'test-123', pid: 9999 }),
        } as Response);
      }
      if (typeof url === 'string' && url.startsWith('/api/modules/updates/run?runId=')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            runId: 'test-123',
            status: 'running',
            pid: 9999,
            startedAt: new Date().toISOString(),
            exitCode: null,
            timestamp: new Date().toISOString(),
          }),
        } as Response);
      }
      if (url === '/api/modules/updates/run') {
        return Promise.resolve({
          ok: true,
          json: async () => mockRunHistory,
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockSnapshot,
      } as Response);
    });

    await renderPage();

    // Click "Update All" to open confirmation
    const updateButtons = screen.getAllByText('Update All');
    await act(async () => {
      fireEvent.click(updateButtons[0]);
    });

    // Click "Confirm" in the modal
    const confirmButton = screen.getByText('Confirm');
    await act(async () => {
      fireEvent.click(confirmButton);
    });

    // Verify the POST to /api/modules/updates/run was called with type: packages
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/updates/run',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ type: 'packages' }),
      })
    );

    // Should show "Installing Updates..." progress
    await waitFor(() => {
      expect(screen.getByText('Installing Updates...')).toBeDefined();
    });
  });

  it('provides independent live log controls and a synchronized full-screen view', async () => {
    global.fetch = vi.fn().mockImplementation((url: string, opts?: RequestInit) => {
      if (url === '/api/modules/updates/run' && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, runId: 'test-123', pid: 9999 }),
        } as Response);
      }
      if (typeof url === 'string' && url.startsWith('/api/modules/updates/run?runId=')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            runId: 'test-123',
            status: 'running',
            pid: 9999,
            startedAt: new Date().toISOString(),
            exitCode: null,
            timestamp: new Date().toISOString(),
            logContent: 'Reading package lists...\nInstalling nginx...',
          }),
        } as Response);
      }
      if (url === '/api/modules/updates/run') {
        return Promise.resolve({
          ok: true,
          json: async () => mockRunHistory,
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockSnapshot,
      } as Response);
    });

    await renderPage();

    const updateButtons = screen.getAllByText('Update All');
    await act(async () => {
      fireEvent.click(updateButtons[0]);
    });

    const confirmButton = screen.getByText('Confirm');
    await act(async () => {
      fireEvent.click(confirmButton);
    });

    const followButton = await screen.findByRole('button', { name: 'Follow live output' });
    const autoScrollButton = screen.getByRole('button', { name: 'Autoscroll output' });
    const wrapButton = screen.getByRole('button', { name: 'Wrap output' });
    expect(followButton).toHaveAttribute('aria-pressed', 'true');
    expect(autoScrollButton).toHaveAttribute('aria-pressed', 'true');
    expect(wrapButton).toHaveAttribute('aria-pressed', 'true');

    await act(async () => {
      fireEvent.click(autoScrollButton);
    });
    expect(autoScrollButton).toHaveAttribute('aria-pressed', 'false');
    expect(followButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Open logs full screen' }));
    const dialog = screen.getByRole('dialog', { name: 'System update logs' });
    expect(screen.getByRole('log', { name: 'System update logs output' })).toHaveTextContent(
      'Installing nginx...'
    );
    expect(screen.getAllByRole('button', { name: 'Autoscroll output' }).at(-1)).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close System update logs' }));
    expect(dialog).not.toBeInTheDocument();
  });

  it('locks the update action while the submission request is pending', async () => {
    global.fetch = vi.fn().mockImplementation((url: string, opts?: RequestInit) => {
      if (url === '/api/modules/updates/run' && opts?.method === 'POST') {
        return new Promise<Response>(() => {});
      }
      if (url === '/api/modules/updates/run') {
        return Promise.resolve({ ok: true, json: async () => mockRunHistory } as Response);
      }
      return Promise.resolve({ ok: true, json: async () => mockSnapshot } as Response);
    });

    await renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Update All' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    const pendingButtons = screen.getAllByRole('button', { name: 'Updating...' });
    expect(pendingButtons).toHaveLength(1);
    pendingButtons.forEach((button) => expect(button).toBeDisabled());
  });

  it('renders "No updates found" when no updates are available', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/modules/updates/run') {
        return Promise.resolve({
          ok: true,
          json: async () => mockRunHistory,
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          ...mockSnapshot,
          counts: { security: 0, regular: 0, optional: 0, language: 0 },
          updates: [],
          pendingRestart: false,
        }),
      });
    });

    await renderPage();

    await waitFor(() => {
      expect(screen.getByText('No updates found')).toBeVisible();
      expect(screen.queryByText('High Priority')).toBeNull();
      expect(screen.queryByText('Pending')).toBeNull();
      expect(screen.queryByText('Update trends')).toBeNull();
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.getByText('No reboot required')).toBeDefined(); // Reboot Required
    });
  });

  it('filters the list without changing the scope of the APT action', async () => {
    await renderPage();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'NGINX' } });
    expect(screen.getByText('nginx')).toBeVisible();
    expect(screen.queryByText('linux-image-generic')).toBeNull();
    expect(screen.getByRole('button', { name: 'Update All' })).toBeEnabled();
  });

  it('expands recent runs in place and distinguishes skipped updates', async () => {
    const runs = Array.from({ length: 6 }, (_, i) => ({
      runId: String(i),
      type: 'servermon',
      trigger: 'scheduled',
      status: 'skipped',
      startedAt: new Date().toISOString(),
      pid: 0,
    }));
    vi.mocked(global.fetch).mockImplementation(async (url) =>
      Response.json(String(url).endsWith('/run') ? { runs } : mockSnapshot)
    );
    await renderPage();
    expect(screen.getAllByText('skipped')).toHaveLength(5);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'History' }));
    });
    expect(screen.getAllByText('skipped')).toHaveLength(6);
    expect(screen.getAllByText('scheduled')).toHaveLength(6);
  });

  it('does not offer an APT upgrade when only language updates are available', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      Response.json({
        ...mockSnapshot,
        counts: { security: 0, regular: 0, optional: 0, language: 1 },
        updates: [{ ...mockSnapshot.updates[0], name: 'typescript', manager: 'npm' }],
      })
    );
    await renderPage();
    expect(screen.getByText('typescript')).toBeVisible();
    expect(screen.queryByRole('button', { name: /update all|update apt/i })).toBeNull();
    expect(screen.getByText(/separately/i)).toBeVisible();
  });

  it.each(['completed', 'failed', 'skipped', 'unknown'])(
    'stops polling a %s run',
    async (status) => {
      vi.useFakeTimers();
      try {
        await renderPage();
        vi.mocked(global.fetch)
          .mockClear()
          .mockResolvedValueOnce(Response.json({ success: true, runId: 'run1' }))
          .mockResolvedValueOnce(
            Response.json({
              runId: 'run1',
              status,
              pid: 123,
              startedAt: new Date().toISOString(),
              exitCode: null,
            })
          );
        fireEvent.click(screen.getAllByRole('button', { name: 'Update All' })[0]);
        await act(async () => {
          fireEvent.click(screen.getByText('Confirm'));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(6000);
        });
        const urls = vi.mocked(global.fetch).mock.calls.map(([url]) => String(url));
        expect(urls.filter((url) => url.includes('?runId='))).toHaveLength(1);
        expect(urls.filter((url) => url === '/api/modules/updates')).toHaveLength(
          status === 'completed' ? 1 : 0
        );
        expect(screen.getByRole('button', { name: 'Dismiss' })).toBeVisible();
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('retains the last successful snapshot and blocks installation until a retry succeeds', async () => {
    await renderPage();
    vi.mocked(global.fetch).mockResolvedValueOnce(Response.json({}, { status: 500 }));
    const check = screen.getByRole('button', { name: 'Check for Updates' });
    fireEvent.click(check);
    expect(await screen.findByText(/Refresh failed/)).toBeVisible();
    expect(screen.getByText('nginx')).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Update All' })[0]).toBeDisabled();
    fireEvent.click(check);
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Update All' })[0]).toBeEnabled()
    );
    expect(screen.queryByText(/Refresh failed/)).toBeNull();
  });

  it('offers retry instead of displaying zero counts when the first check fails', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('Failed to load'));

    await renderPage();

    expect(screen.getByText('Updates unavailable')).toBeVisible();
    expect(screen.queryByText('Reboot Required')).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('does not render ServerMon service controls in system updates', async () => {
    await renderPage();

    expect(screen.queryByText('ServerMon Services')).toBeNull();
    expect(screen.queryByText('Agent Installed')).toBeNull();
    expect(global.fetch).not.toHaveBeenCalledWith('/api/modules/updates/agent');
  });
});
