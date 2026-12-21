import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act, within } from '@testing-library/react';
import CronsWidget from './CronsWidget';

const mockCronsSnapshot = {
  summary: { active: 5, total: 10, disabled: 5, userCrons: 3, systemCrons: 7 },
  crontabAvailable: true,
  source: 'crontab',
};

describe('CronsWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify(mockCronsSnapshot), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
  });

  it('renders active crons count', async () => {
    await act(async () => {
      render(<CronsWidget />);
    });
    // Use data-testid if available or find by label then value
    await waitFor(() => screen.getByText('Active'));
    const summarySection = screen.getByText('Active').closest('div')!;
    expect(within(summarySection).getByText('5')).toBeDefined();
  });

  it('renders total crons count', async () => {
    await act(async () => {
      render(<CronsWidget />);
    });
    // The widget shows s.active, s.disabled etc. total is not directly in a text span with 'total'
    await waitFor(() => expect(screen.getByText('10 total')).toBeDefined());
  });

  it('shows an error instead of zero counts when the request fails', async () => {
    global.fetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
    render(<CronsWidget />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Unable to load cron jobs.');
    expect(screen.queryByText('0 total')).toBeNull();
  });

  it('shows loading state initially', () => {
    global.fetch = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const { container } = render(<CronsWidget />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Loading cron jobs...');
    expect(container.querySelector('.animate-spin')?.getAttribute('aria-hidden')).toBe('true');
  });
});
