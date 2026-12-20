import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SelfServiceWidget from './SelfServiceWidget';

describe('SelfServiceWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/modules/self-service/templates')) {
        return {
          ok: true,
          json: async () => ({
            templates: [
              { id: 'redis', name: 'Redis' },
              { id: 'caddy', name: 'Caddy' },
            ],
          }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          jobs: [
            {
              id: 'job-1',
              templateId: 'redis',
              templateName: 'Redis',
              methodId: 'docker',
              config: {},
              status: 'success',
              steps: [],
            },
            {
              id: 'job-2',
              templateId: 'caddy',
              templateName: 'Caddy',
              methodId: 'apt',
              config: {},
              status: 'running',
              steps: [],
            },
          ],
        }),
      } as Response;
    }) as typeof fetch;
  });

  it('summarizes templates and jobs and renders a 44px touch-target link', async () => {
    render(<SelfServiceWidget />);

    await waitFor(() => expect(screen.getByText('Self Service')).toBeTruthy());
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('Redis')).toBeTruthy();
    expect(screen.getByText('Caddy')).toBeTruthy();

    const viewAllLink = screen.getByRole('link', { name: /view all/i });
    expect(viewAllLink).toHaveAttribute('href', '/self-service');
    expect(viewAllLink.className).toContain('min-h-[44px]');
  });

  it('shows empty state when no installations exist', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ templates: [], jobs: [] }),
    } as Response);

    render(<SelfServiceWidget />);

    expect(await screen.findByText('No installations yet')).toBeTruthy();
  });

  it('shows a retryable error instead of empty state when both requests fail', async () => {
    let shouldFail = true;
    global.fetch = vi.fn(async () => {
      if (shouldFail) throw new Error('network down');
      return {
        ok: true,
        json: async () => ({ templates: [{ id: 'redis', name: 'Redis' }], jobs: [] }),
      } as Response;
    }) as typeof fetch;

    render(<SelfServiceWidget />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Unable to load self-service data.'
    );
    expect(screen.queryByText('No installations yet')).toBeNull();

    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByText('No installations yet')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps templates visible when history returns an invalid payload', async () => {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/modules/self-service/templates')) {
        return {
          ok: true,
          json: async () => ({ templates: [{ id: 'redis', name: 'Redis' }] }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({ jobs: 'invalid' }),
      } as Response;
    }) as typeof fetch;

    render(<SelfServiceWidget />);

    expect(await screen.findByRole('status')).toHaveTextContent('Unable to load install history.');
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getAllByText('—')).toHaveLength(2);
    expect(screen.queryByText('No installations yet')).toBeNull();
  });

  it('retains loaded data when a manual retry fails', async () => {
    let failNext = false;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/modules/self-service/templates')) {
        return failNext
          ? new Response(null, { status: 500 })
          : ({
              ok: true,
              json: async () => ({ templates: [{ id: 'redis', name: 'Redis' }] }),
            } as Response);
      }
      return new Response(null, { status: 500 });
    }) as typeof fetch;

    render(<SelfServiceWidget />);
    expect(await screen.findByRole('status')).toHaveTextContent('Unable to load install history.');
    expect(screen.getByText('1')).toBeTruthy();

    failNext = true;
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Unable to refresh self-service data. Showing previous data.'
    );
    expect(screen.getByText('1')).toBeTruthy();
  });

  it('aborts in-flight requests on unmount', async () => {
    const signals: AbortSignal[] = [];
    global.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    }) as typeof fetch;

    const { unmount } = render(<SelfServiceWidget />);
    expect(signals.length).toBeGreaterThanOrEqual(2);
    unmount();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
});
