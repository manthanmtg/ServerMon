import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent, within } from '@testing-library/react';
import CronsPage from './CronsPage';
import { ToastProvider } from '@/components/ui/toast';

const mockCronsSnapshot = {
  jobs: [
    {
      id: 'job1',
      user: 'root',
      minute: '0',
      hour: '0',
      dayOfMonth: '*',
      month: '*',
      dayOfWeek: '*',
      command: 'echo "hello"',
      source: 'user',
      enabled: true,
      expression: '0 0 * * *',
      nextRuns: [new Date(Date.now() + 60000).toISOString()],
      comment: 'Test job',
    },
    {
      id: 'job2',
      user: 'www-data',
      minute: '*/5',
      hour: '*',
      dayOfMonth: '*',
      month: '*',
      dayOfWeek: '*',
      command: 'php artisan schedule:run',
      source: 'user',
      enabled: true,
      expression: '*/5 * * * *',
      nextRuns: [new Date(Date.now() + 300000).toISOString()],
    },
  ],
  summary: { total: 2, active: 2, disabled: 0, userCrons: 2, systemCrons: 0 },
  systemDirs: [],
  recentLogs: [],
  crontabAvailable: true,
  source: 'crontab',
  cronRuns: [],
};

vi.mock('@/components/layout/ProShell', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="pro-shell">{children}</div>
  ),
}));

describe('CronsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/run')) {
        return Promise.resolve({ ok: true, json: async () => [] });
      }
      if (url.includes('api/modules/crons')) {
        return Promise.resolve({ ok: true, json: async () => mockCronsSnapshot });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true)
    );
  });

  const renderPage = async () => {
    await act(async () => {
      render(
        <ToastProvider>
          <CronsPage />
        </ToastProvider>
      );
    });
  };

  it('renders stats correctly', async () => {
    await renderPage();
    await waitFor(() => expect(screen.getAllByText('2').length).toBeGreaterThan(0));
  });

  it('renders job list', async () => {
    await renderPage();
    await waitFor(() => expect(screen.getByText('echo "hello"')).toBeDefined());
    expect(screen.getByText('php artisan schedule:run')).toBeDefined();
  });

  it('filters by search', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('echo "hello"'));
    const searchInput = screen.getByPlaceholderText(/Search/i);
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'artisan' } });
    });
    expect(screen.queryByText('echo "hello"')).toBeNull();
    expect(screen.getByText('php artisan schedule:run')).toBeDefined();
  });

  it('filters by status', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('echo "hello"'));
    const statusSelect = screen.getByDisplayValue('All status');
    await act(async () => {
      fireEvent.change(statusSelect, { target: { value: 'disabled' } });
    });
    expect(screen.queryByText('echo "hello"')).toBeNull();
  });

  it('clears search, source, and status together without changing the sort order', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Filter & sort' }));
    fireEvent.change(screen.getByLabelText('Sort jobs by'), { target: { value: 'nextRun' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sort descending' }));
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'system' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'disabled' } });
    fireEvent.change(screen.getByLabelText('Search jobs'), { target: { value: 'artisan' } });
    expect(screen.getByText('No matching jobs')).toBeVisible();
    expect(screen.getByText('0 of 2 jobs')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    const rows = screen.getAllByTestId('cron-job-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('php artisan schedule:run');
    expect(screen.getByRole('button', { name: 'Next run, sorted descending' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Next run, sorted descending' }));
    expect(screen.getAllByTestId('cron-job-row')[0]).toHaveTextContent('echo "hello"');
  });

  it('keeps system jobs inspectable and read-only', async () => {
    const job = {
      ...mockCronsSnapshot.jobs[0],
      source: 'etc-cron.d',
      sourceFile: '/etc/cron.d/test',
    };
    vi.mocked(global.fetch).mockResolvedValueOnce(
      Response.json({
        ...mockCronsSnapshot,
        jobs: [job],
        summary: {
          total: 1,
          active: 1,
          disabled: 0,
          userCrons: 0,
          systemCrons: 1,
          nextRunJob: 'echo',
          nextRunTime: job.nextRuns[0],
        },
      })
    );
    await renderPage();
    const row = within(screen.getByTestId('cron-job-row'));
    expect(row.getByText('Read-only')).toBeVisible();
    expect(row.queryByRole('button', { name: /Run Now|Edit|Disable|Delete/ })).toBeNull();
    fireEvent.click(row.getByRole('button', { name: /Show next runs/ }));
    expect(screen.getByText(/\/etc\/cron.d\/test/)).toBeVisible();
    expect(screen.getByText('Next 5 runs')).toBeVisible();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('moves focus and selection together when navigating tabs with the keyboard', async () => {
    await renderPage();
    const jobs = screen.getByRole('tab', { name: 'jobs' });
    fireEvent.keyDown(jobs, { key: 'ArrowLeft' });
    const logs = screen.getByRole('tab', { name: 'system logs' });
    expect(logs).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'system logs' })).toBeVisible();
    fireEvent.keyDown(logs, { key: 'Home' });
    expect(jobs).toHaveFocus();
    expect(jobs).toHaveAttribute('aria-selected', 'true');
  });

  it('preserves the current view when changing the refresh interval', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Search jobs'), { target: { value: 'artisan' } });
    fireEvent.change(screen.getByLabelText('Auto-refresh interval'), {
      target: { value: '60000' },
    });
    expect(screen.getByLabelText('Search jobs')).toHaveValue('artisan');
    expect(screen.getAllByTestId('cron-job-row')).toHaveLength(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('opens add modal', async () => {
    await renderPage();
    const addBtn = screen.getByText('New Job');
    await act(async () => {
      fireEvent.click(addBtn);
    });
    expect(screen.getByText('Create Cron Job')).toBeDefined();
  });

  it('labels the create job dialog and close control', async () => {
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByText('New Job'));
    });

    const dialog = screen.getByRole('dialog', { name: 'Create Cron Job' });
    expect(within(dialog).getByRole('button', { name: 'Close create job dialog' })).toBeDefined();
  });

  it('handles job toggle via PUT', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('echo "hello"'));
    const row = screen.getByText('echo "hello"').closest('tr')!;
    const toggleBtn = within(row).getByTitle('Disable');
    await act(async () => {
      fireEvent.click(toggleBtn);
    });
    // Click confirm in modal
    const confirmBtn = await waitFor(() =>
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disable' })
    );
    await act(async () => {
      fireEvent.click(confirmBtn);
    });
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('job1'),
      expect.objectContaining({ method: 'PUT' })
    );
  });

  it('handles job deletion', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('echo "hello"'));
    const row = screen.getByText('echo "hello"').closest('tr')!;
    const deleteBtn = within(row).getByTitle('Delete');
    await act(async () => {
      fireEvent.click(deleteBtn);
    });
    // Click confirm in modal
    const confirmBtn = await waitFor(() =>
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' })
    );
    await act(async () => {
      fireEvent.click(confirmBtn);
    });
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('job1'),
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('switches to manual run tab', async () => {
    await renderPage();
    const manualTab = screen.getByText('manual run history');
    await act(async () => {
      fireEvent.click(manualTab);
    });
    expect(screen.getByText('Manual Execution History')).toBeDefined();
  });

  it('exposes the view switcher as an accessible tablist', async () => {
    await renderPage();

    const tablist = screen.getByRole('tablist', { name: 'Cron views' });
    const jobsTab = within(tablist).getByRole('tab', { name: 'jobs' });
    const logsTab = within(tablist).getByRole('tab', { name: 'system logs' });

    expect(jobsTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'jobs' })).toBeDefined();

    await act(async () => {
      fireEvent.click(logsTab);
    });

    expect(jobsTab).toHaveAttribute('aria-selected', 'false');
    expect(logsTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'system logs' })).toBeDefined();
  });

  it('switches to execution logs tab', async () => {
    await renderPage();
    const logsTab = screen.getByText('system logs');
    await act(async () => {
      fireEvent.click(logsTab);
    });
    expect(screen.getByText('Recent System Cron Logs')).toBeDefined();
  });

  it('handles manual refresh', async () => {
    await renderPage();
    const refreshBtn = screen.getByText('Refresh now');
    await act(async () => {
      fireEvent.click(refreshBtn);
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('renders presets in builder', async () => {
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByText('New Job'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Presets'));
    });
    expect(screen.getByText('Every minute')).toBeDefined();
  });

  it('handles next runs view', async () => {
    await renderPage();
    await waitFor(() => screen.getByText('echo "hello"'));
    const row = screen.getByText('echo "hello"').closest('tr')!;
    const expandBtn = within(row).getByRole('button', {
      name: 'Show next runs for echo "hello"',
    });
    await act(async () => {
      fireEvent.click(expandBtn);
    });
    expect(screen.getByText('Next 5 runs')).toBeDefined();
  });

  it('handles sort by command', async () => {
    await renderPage();
    const header = screen.getByText('Command');
    await act(async () => {
      fireEvent.click(header);
    });
    // Toggle sort
    await act(async () => {
      fireEvent.click(header);
    });
    expect(screen.getByText('echo "hello"')).toBeDefined();
  });

  it('filters by source', async () => {
    await renderPage();
    const sourceSelect = screen.getByDisplayValue('All sources');
    await act(async () => {
      fireEvent.change(sourceSelect, { target: { value: 'user' } });
    });
    expect(screen.getByText('echo "hello"')).toBeDefined();
  });

  it('opens an accessible live run dialog with metadata and independent controls', async () => {
    global.fetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/modules/crons/job1/run' && options?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            run: {
              runId: 'run-1',
              jobId: 'job1',
              command: 'echo "hello"',
              pid: 4242,
              status: 'running',
              exitCode: null,
              stdout: 'hello',
              stderr: '',
              startedAt: '2026-08-20T03:30:00.000Z',
            },
          }),
        } as Response);
      }
      if (url.includes('/run')) {
        return Promise.resolve({ ok: true, json: async () => [] } as Response);
      }
      return Promise.resolve({ ok: true, json: async () => mockCronsSnapshot } as Response);
    });

    await renderPage();
    const row = (await screen.findByText('echo "hello"')).closest('tr')!;
    fireEvent.click(within(row).getByTitle('Run Now'));
    fireEvent.click(
      within(screen.getByRole('alertdialog', { name: 'Confirm Execution' })).getByRole('button', {
        name: 'Run Now',
      })
    );

    const dialog = await screen.findByRole('dialog', { name: 'Run output' });
    expect(within(dialog).getByText('echo "hello"')).toBeVisible();
    expect(within(dialog).getByText('PID 4242')).toBeVisible();
    expect(within(dialog).getByRole('log', { name: 'Run output output' })).toHaveTextContent(
      'hello'
    );
    expect(within(dialog).getByRole('button', { name: 'Follow live output' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(within(dialog).getByRole('button', { name: 'Autoscroll output' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(within(dialog).getByRole('button', { name: 'Run in Background' })).toBeVisible();
  });

  it('shows a loading state while fetching historical run output and renders the result', async () => {
    const historyRun = {
      runId: 'run/hist-1',
      jobId: 'job 1',
      command: 'echo "history"',
      pid: 1010,
      status: 'completed' as const,
      exitCode: 0,
      stdout: '',
      stderr: '',
      startedAt: '2026-08-20T03:30:00.000Z',
      finishedAt: '2026-08-20T03:30:02.000Z',
    };
    let resolveDetail!: (value: Response) => void;
    const detailPromise = new Promise<Response>((resolve) => {
      resolveDetail = resolve;
    });

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('runId=')) {
        return detailPromise;
      }
      if (url === '/api/modules/crons/all/run') {
        return Promise.resolve(Response.json([historyRun]));
      }
      return Promise.resolve(Response.json(mockCronsSnapshot));
    });

    await renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'manual run history' }));
    fireEvent.click(await screen.findByRole('button', { name: 'VIEW LOG' }));

    const dialog = await screen.findByRole('dialog', { name: 'Run output' });
    expect(within(dialog).getByText('Loading run output…')).toBeVisible();
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/crons/job%201/run?runId=run%2Fhist-1',
      expect.any(Object)
    );

    await act(async () => {
      resolveDetail(Response.json({ ...historyRun, stdout: 'archived output' }));
    });

    await waitFor(() =>
      expect(within(dialog).getByRole('log', { name: 'Run output output' })).toHaveTextContent(
        'archived output'
      )
    );
  });

  it('surfaces an error toast when loading historical run output fails', async () => {
    const historyRun = {
      runId: 'run-err',
      jobId: 'job1',
      command: 'echo "err"',
      pid: 2020,
      status: 'failed' as const,
      exitCode: 1,
      stdout: '',
      stderr: '',
      startedAt: '2026-08-20T03:30:00.000Z',
      finishedAt: '2026-08-20T03:30:01.000Z',
    };

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('runId=')) {
        return Promise.resolve(Response.json({ error: 'Run log missing' }, { status: 404 }));
      }
      if (url === '/api/modules/crons/all/run') {
        return Promise.resolve(Response.json([historyRun]));
      }
      return Promise.resolve(Response.json(mockCronsSnapshot));
    });

    await renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'manual run history' }));
    fireEvent.click(await screen.findByRole('button', { name: 'VIEW LOG' }));

    expect(await screen.findByText('Could not load run output')).toBeVisible();
    expect(screen.getByText('Run log missing')).toBeVisible();
    const dialog = screen.getByRole('dialog', { name: 'Run output' });
    expect(within(dialog).getByText('No output was produced by this run.')).toBeVisible();
  });

  it('ignores stale historical run detail responses after closing the modal', async () => {
    const historyRun = {
      runId: 'run-stale',
      jobId: 'job1',
      command: 'echo "stale"',
      pid: 3030,
      status: 'completed' as const,
      exitCode: 0,
      stdout: '',
      stderr: '',
      startedAt: '2026-08-20T03:30:00.000Z',
      finishedAt: '2026-08-20T03:30:01.000Z',
    };
    let resolveDetail!: (value: Response) => void;
    const detailPromise = new Promise<Response>((resolve) => {
      resolveDetail = resolve;
    });

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('runId=')) {
        return detailPromise;
      }
      if (url === '/api/modules/crons/all/run') {
        return Promise.resolve(Response.json([historyRun]));
      }
      return Promise.resolve(Response.json(mockCronsSnapshot));
    });

    await renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'manual run history' }));
    fireEvent.click(await screen.findByRole('button', { name: 'VIEW LOG' }));
    const dialog = await screen.findByRole('dialog', { name: 'Run output' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Run output' })).toBeNull();

    await act(async () => {
      resolveDetail(Response.json({ ...historyRun, stdout: 'too late' }));
    });

    expect(screen.queryByRole('dialog', { name: 'Run output' })).toBeNull();
  });

  it('scopes copy state to the selected row only', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    await renderPage();
    const firstRow = (await screen.findByText('echo "hello"')).closest('tr')!;
    const secondRow = screen.getByText('php artisan schedule:run').closest('tr')!;

    await act(async () => {
      fireEvent.click(within(firstRow).getByRole('button', { name: 'Copy expression 0 0 * * *' }));
    });

    expect(writeText).toHaveBeenCalledWith('0 0 * * *');
    expect(within(firstRow).getByRole('button', { name: 'Expression copied' })).toBeVisible();
    expect(
      within(secondRow).getByRole('button', { name: 'Copy expression */5 * * * *' })
    ).toBeVisible();
  });

  it('disables only the row with an active pending action', async () => {
    let resolveToggle!: (value: Response) => void;
    const togglePromise = new Promise<Response>((resolve) => {
      resolveToggle = resolve;
    });

    global.fetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/modules/crons/job1' && options?.method === 'PUT') {
        return togglePromise;
      }
      if (url.includes('api/modules/crons')) {
        return Promise.resolve(Response.json(mockCronsSnapshot));
      }
      return Promise.resolve(Response.json({}));
    });

    await renderPage();
    const firstRow = (await screen.findByText('echo "hello"')).closest('tr')!;
    const secondRow = screen.getByText('php artisan schedule:run').closest('tr')!;

    fireEvent.click(within(firstRow).getByTitle('Disable'));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disable' })
    );

    await waitFor(() => {
      expect(within(firstRow).getByTitle('Disable')).toBeDisabled();
      expect(within(firstRow).getByTitle('Delete')).toBeDisabled();
    });
    expect(within(secondRow).getByTitle('Disable')).not.toBeDisabled();
    expect(within(secondRow).getByTitle('Delete')).not.toBeDisabled();

    await act(async () => {
      resolveToggle(Response.json({ message: 'Job disabled' }));
    });

    await waitFor(() => {
      expect(within(firstRow).getByTitle('Disable')).not.toBeDisabled();
    });
  });
});
