import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { AgentUpdateCenter } from './AgentUpdateCenter';

describe('AgentUpdateCenter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders existing jobs and version inventory', async () => {
    const jobs = [
      {
        _id: 'j1',
        targets: { mode: 'fleet' },
        versionTarget: '1.2.0',
        status: 'running',
      },
    ];
    const nodes = [
      { _id: 'n1', name: 'A', slug: 'a', agentVersion: '1.1.0' },
      { _id: 'n2', name: 'B', slug: 'b', agentVersion: '1.1.0' },
      { _id: 'n3', name: 'C', slug: 'c', agentVersion: '1.2.0' },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/fleet/nodes')) {
          return { ok: true, json: async () => ({ nodes, total: nodes.length }) };
        }
        return { ok: true, json: async () => ({ jobs }) };
      })
    );

    await act(async () => {
      render(<AgentUpdateCenter />);
    });

    await waitFor(() => {
      expect(screen.getByText('1.2.0')).toBeDefined();
    });
    expect(screen.getByText(/Agent version inventory/)).toBeDefined();

    const table = screen.getByRole('table', { name: 'Agent update jobs' });
    expect(table.className).toContain('max-md:block');
    expect(table.querySelector('thead')?.className).toContain('max-md:sr-only');
    expect(screen.getByRole('columnheader', { name: 'Version' })).toBeDefined();
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeDefined();

    const row = table.querySelector('tbody tr');
    expect(row?.className).toContain('max-md:grid');

    const rowHeader = screen.getByRole('rowheader', { name: '1.2.0' });
    expect(rowHeader.className).toContain('max-md:break-all');

    const cells = row?.querySelectorAll('td') ?? [];
    expect(cells[0]?.className).toContain('max-md:col-span-full');
    expect(cells[0]?.className).toContain('break-words');
    expect(cells[1]?.className).toContain('max-md:justify-self-end');
    expect(cells[2]?.className).toContain('max-md:col-span-full');
    expect(cells[3]?.className).toContain('max-md:col-span-full');

    const newJobButton = screen.getByRole('button', { name: 'New update job' });
    const pauseButton = screen.getByRole('button', { name: 'Pause' });
    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(newJobButton.className).toContain('max-md:min-h-[44px]');
    expect(pauseButton.className).toContain('max-md:min-h-[44px]');
    expect(cancelButton.className).toContain('max-md:min-h-[44px]');
  });

  it('hides the empty actions cell on mobile for completed jobs', async () => {
    const jobs = [
      {
        _id: 'j2',
        targets: { mode: 'tag', tag: 'edge' },
        versionTarget: '1.3.0',
        status: 'completed',
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/fleet/nodes')) {
          return { ok: true, json: async () => ({ nodes: [], total: 0 }) };
        }
        return { ok: true, json: async () => ({ jobs }) };
      })
    );

    await act(async () => {
      render(<AgentUpdateCenter />);
    });

    await waitFor(() => {
      expect(screen.getByText('1.3.0')).toBeDefined();
    });

    const row = screen.getByRole('table', { name: 'Agent update jobs' }).querySelector('tbody tr');
    const cells = row?.querySelectorAll('td') ?? [];
    expect(cells[3]?.className).toContain('max-md:hidden');
  });

  it('clicking New update job opens form and submits', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url === '/api/fleet/updates') {
        return {
          ok: true,
          json: async () => ({ job: { _id: 'new', versionTarget: '2.0.0' } }),
        };
      }
      if (url.startsWith('/api/fleet/nodes')) {
        return { ok: true, json: async () => ({ nodes: [] }) };
      }
      return { ok: true, json: async () => ({ jobs: [] }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<AgentUpdateCenter />);
    });

    await waitFor(() => {
      expect(screen.getByText('New update job')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('New update job'));
    });

    await waitFor(() => {
      expect(screen.getByText('Create job')).toBeDefined();
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Version target'), {
        target: { value: '2.0.0' },
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Create job'));
    });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            url === '/api/fleet/updates' &&
            (init as { method?: string } | undefined)?.method === 'POST'
        )
      ).toBe(true);
    });
  });
});
