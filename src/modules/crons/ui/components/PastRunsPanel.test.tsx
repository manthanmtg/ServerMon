import { render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { PastRunsPanel } from './PastRunsPanel';
import type { CronRunStatus } from '../../types';

const run: CronRunStatus = {
  runId: 'run-1',
  jobId: 'job-1',
  command: 'node scripts/very-long-cron-command-name-that-should-not-force-page-width.js',
  pid: 1234,
  startedAt: '2026-05-07T03:00:00.000Z',
  finishedAt: '2026-05-07T03:01:00.000Z',
  status: 'completed',
  stdout: 'done',
  stderr: '',
  exitCode: 0,
};

describe('PastRunsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('announces loading while fetching run history', () => {
    global.fetch = vi.fn<typeof fetch>(() => new Promise(() => {}));

    render(<PastRunsPanel onShowOutput={vi.fn()} />);

    expect(screen.getByRole('status', { name: 'Loading run history' })).toBeDefined();
  });

  it('renders global history as compact cards on mobile and a scrollable table on md+', async () => {
    global.fetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify([run]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    render(<PastRunsPanel onShowOutput={vi.fn()} />);

    const table = await screen.findByRole('table', { name: 'Manual run history' });
    const scroller = table.parentElement;

    expect(scroller).toHaveClass('md:overflow-x-auto');
    expect(scroller).not.toHaveClass('overflow-x-auto');
    expect(table).toHaveClass('max-md:block', 'md:min-w-[520px]');
    expect(table).not.toHaveClass('min-w-[520px]');
    expect(table.querySelector('thead')).toHaveClass('max-md:sr-only');
    expect(table.querySelector('tbody')).toHaveClass('max-md:block');
    expect(table.querySelectorAll('th[scope="col"]')).toHaveLength(4);

    const command = within(table).getByText(run.command);
    expect(command).toHaveClass('max-md:break-all', 'max-md:whitespace-normal', 'md:truncate');

    const row = within(table).getAllByRole('row')[1];
    expect(row).toHaveClass('max-md:grid', 'max-md:grid-cols-[minmax(0,1fr)_auto]');
    expect(within(row).getByRole('button', { name: 'VIEW LOG' })).toHaveClass(
      'min-h-[44px]',
      'max-md:w-full'
    );

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/modules/crons/all/run',
        expect.objectContaining({
          cache: 'no-store',
          signal: expect.any(AbortSignal),
        })
      )
    );
  });

  it('renders per-job history rows as compact cards without a command column', async () => {
    global.fetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify([run]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    render(<PastRunsPanel jobId="job-1" onShowOutput={vi.fn()} />);

    const table = await screen.findByRole('table', { name: 'Manual run history' });
    expect(table.querySelectorAll('th[scope="col"]')).toHaveLength(3);

    const viewLogButton = within(table).getByRole('button', { name: 'VIEW LOG' });
    expect(viewLogButton.closest('td')).toHaveClass('max-md:col-span-full', 'max-md:row-start-2');
    expect(within(table).queryByText(run.command)).toBeNull();
  });

  it('shows an error with retry when run history cannot be loaded', async () => {
    global.fetch = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 500 })));

    render(<PastRunsPanel onShowOutput={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load run history.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined();
  });

  it('shows an error when run history payload is malformed', async () => {
    global.fetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ runs: [run] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    render(<PastRunsPanel onShowOutput={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load run history.');
  });

  it('shows an error when run history contains invalid run rows', async () => {
    global.fetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        Promise.resolve(
          new Response(
            JSON.stringify([
              {
                ...run,
                status: 'stale',
              },
            ]),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          )
        )
      )
    );

    render(<PastRunsPanel onShowOutput={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load run history.');
  });
});
