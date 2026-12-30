import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { TroubleshootingAssistant } from './TroubleshootingAssistant';

describe('TroubleshootingAssistant', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders input and diagnose button', async () => {
    vi.stubGlobal('fetch', vi.fn());

    await act(async () => {
      render(<TroubleshootingAssistant />);
    });

    expect(screen.getByLabelText('Node slug')).toBeDefined();
    expect(screen.getByText('Diagnose')).toBeDefined();
  });

  it('clicking Diagnose resolves slug then posts diagnose', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/fleet/nodes?search=')) {
        return {
          ok: true,
          json: async () => ({
            nodes: [{ _id: 'n1', slug: 'edge-01' }],
            total: 1,
          }),
        };
      }
      if (url.endsWith('/diagnose') && init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            kind: 'client',
            targetId: 'n1',
            steps: [
              {
                step: 'checkHubReachability',
                status: 'fail',
                evidence: 'pending-phase-2',
              },
            ],
            summary: 'fail',
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<TroubleshootingAssistant />);
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Node slug'), {
        target: { value: 'edge-01' },
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Diagnose'));
    });

    await waitFor(() => {
      expect(screen.getByText('checkHubReachability')).toBeDefined();
    });
    const table = screen.getByRole('table', { name: 'Diagnostic results for n1' });
    expect(table.className).toContain('max-md:block');
    expect(table.querySelector('thead')?.className).toContain('max-md:sr-only');

    const row = table.querySelector('tbody tr');
    expect(row?.className).toContain('max-md:grid');

    const rowHeader = screen.getByRole('rowheader', { name: 'checkHubReachability' });
    expect(rowHeader.className).toContain('max-md:break-all');
    expect(screen.getByRole('columnheader', { name: 'Step' })).toBeDefined();

    const cells = row?.querySelectorAll('td') ?? [];
    expect(cells[1]?.className).toContain('max-md:col-span-full');
    expect(cells[1]?.className).toContain('break-words');
    expect(cells[2]?.className).toContain('max-md:col-span-full');
    expect(cells[3]?.className).toContain('max-md:col-span-full');

    const diagnoseButton = screen.getByRole('button', { name: 'Diagnose' });
    const rerunButton = screen.getByRole('button', { name: 'Rerun' });
    expect(diagnoseButton.className).toContain('max-md:min-h-[44px]');
    expect(rerunButton.className).toContain('max-md:min-h-[44px]');
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          typeof url === 'string' &&
          url.endsWith('/api/fleet/nodes/n1/diagnose') &&
          (init as { method?: string } | undefined)?.method === 'POST'
      )
    ).toBe(true);
  });
});
