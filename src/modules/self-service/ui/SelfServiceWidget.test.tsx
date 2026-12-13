import { render, screen, waitFor } from '@testing-library/react';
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
});
