import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { PreflightReport } from './PreflightReport';

describe('PreflightReport', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders idle then runs preflight and shows results', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            results: [
              {
                id: 'mongo.connection',
                label: 'MongoDB connection',
                status: 'skip',
                detail: 'pending-phase-2',
                fix: 'Configure MONGO_URI',
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<PreflightReport />);
    });

    const runButton = screen.getByRole('button', { name: 'Run preflight' });
    expect(runButton).toBeDefined();
    expect(runButton.className).toContain('max-md:min-h-[44px]');

    await act(async () => {
      fireEvent.click(runButton);
    });

    await waitFor(() => {
      expect(screen.getByText('MongoDB connection')).toBeDefined();
    });
    expect(screen.getByText('Configure MONGO_URI')).toBeDefined();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/fleet/server/preflight',
      expect.objectContaining({ method: 'POST' })
    );

    const table = screen.getByRole('table', { name: 'Preflight checks' });
    expect(table.className).toContain('max-md:block');

    const headers = table.querySelectorAll('thead th');
    expect(headers).toHaveLength(4);
    headers.forEach((header) => {
      expect(header.getAttribute('scope')).toBe('col');
    });
    expect(table.querySelector('thead')?.className).toContain('max-md:sr-only');

    const row = table.querySelector('tbody tr');
    expect(row?.className).toContain('max-md:grid');
    const cells = row?.querySelectorAll('td') ?? [];
    expect(cells[0]?.className).toContain('max-md:break-words');
    expect(cells[2]?.className).toContain('md:max-w-[30ch]');
    expect(cells[2]?.className).toContain('max-md:col-span-full');
    expect(cells[3]?.className).toContain('md:max-w-[30ch]');
    expect(cells[3]?.className).toContain('max-md:col-span-full');
  });
});
