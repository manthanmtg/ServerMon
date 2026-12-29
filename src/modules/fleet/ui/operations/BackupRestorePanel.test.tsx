import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { BackupRestorePanel } from './BackupRestorePanel';

describe('BackupRestorePanel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders existing backup jobs', async () => {
    const jobs = [
      {
        _id: 'b1',
        type: 'manual',
        scopes: ['nodes', 'publicRoutes'],
        destination: { kind: 'local' },
        status: 'completed',
        sizeBytes: 12345,
        manifestPath: '/tmp/m.json',
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ jobs }),
      })
    );

    await act(async () => {
      render(<BackupRestorePanel />);
    });

    await waitFor(() => {
      expect(screen.getByText('completed')).toBeDefined();
    });
    expect(screen.getByText('nodes, publicRoutes')).toBeDefined();

    const runNowButton = screen.getByRole('button', { name: 'Run backup now' });
    expect(runNowButton.className).toContain('max-md:min-h-[44px]');

    const table = screen.getByRole('table', { name: 'Backup jobs' });
    expect(table.className).toContain('max-md:block');

    const headers = table.querySelectorAll('thead th');
    expect(headers).toHaveLength(6);
    headers.forEach((header) => {
      expect(header.getAttribute('scope')).toBe('col');
    });
    expect(table.querySelector('thead')?.className).toContain('max-md:sr-only');

    const row = table.querySelector('tbody tr');
    expect(row?.className).toContain('max-md:grid');
    const cells = row?.querySelectorAll('td') ?? [];
    expect(cells[1]?.className).toContain('max-md:col-span-full');
    expect(cells[1]?.className).toContain('max-md:break-words');
    expect(cells[3]?.className).toContain('md:max-w-[20ch]');
    expect(cells[3]?.className).toContain('md:truncate');
    expect(cells[3]?.className).toContain('max-md:break-all');
    expect(cells[4]?.className).toContain('max-md:col-span-full');

    const restoreButton = screen.getByRole('button', { name: 'Restore' });
    expect(restoreButton.className).toContain('max-md:min-h-[44px]');
  });

  it('clicking Run backup submits form', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({ job: { _id: 'new', status: 'completed' } }),
        };
      }
      return { ok: true, json: async () => ({ jobs: [] }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<BackupRestorePanel />);
    });

    await waitFor(() => {
      expect(screen.getByText('Run backup now')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Run backup now'));
    });

    await waitFor(() => {
      expect(screen.getByText('Run backup')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Run backup'));
    });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            url === '/api/fleet/backups' &&
            (init as { method?: string } | undefined)?.method === 'POST'
        )
      ).toBe(true);
    });
  });
});
