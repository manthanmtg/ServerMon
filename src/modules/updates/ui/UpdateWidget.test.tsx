import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import UpdateWidget from './UpdateWidget';

const mockSnapshot = {
  counts: {
    security: 2,
    regular: 5,
    language: 1,
    optional: 0,
  },
  pendingRestart: true,
};

describe('UpdateWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders nothing initially when snapshot is null', () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => null,
    } as Response);

    const { container } = render(<UpdateWidget />);
    expect(container.firstChild).toBeNull();
  });

  it('renders "No updates found" when there are no updates and no pending restart', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        counts: { security: 0, regular: 0, language: 0, optional: 0 },
        pendingRestart: false,
      }),
    } as Response);

    await act(async () => {
      render(<UpdateWidget />);
    });

    await waitFor(() => {
      expect(screen.getByText('No updates found')).toBeDefined();
    });
  });

  it('includes optional updates in the total', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      Response.json({
        counts: { security: 0, regular: 0, language: 0, optional: 4 },
        pendingRestart: false,
      })
    );
    render(<UpdateWidget />);
    expect(await screen.findAllByText('4')).toHaveLength(2);
  });

  it('renders updates and restart badges when present', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => mockSnapshot,
    } as Response);

    await act(async () => {
      render(<UpdateWidget />);
    });

    await waitFor(() => {
      expect(screen.getByText('Updates')).toBeDefined();
    });

    // Total updates = 2+5+1 = 8
    const totalBadge = screen.getByText('8');
    expect(totalBadge).toBeDefined();
    expect(totalBadge).toHaveClass('tabular-nums', 'motion-reduce:animate-none');

    // Security count
    expect(screen.getByText('Security')).toBeDefined();
    expect(screen.getByText('2')).toBeDefined();

    // Packages count
    expect(screen.getByText('Packages')).toBeDefined();
    expect(screen.getByText('6')).toBeDefined();

    // Reboot badge and indicator glow
    const rebootLabel = screen.getByText('Reboot');
    expect(rebootLabel).toBeDefined();
    const rebootRow = rebootLabel.closest('div.border-dashed');
    expect(rebootRow).toHaveClass('motion-reduce:animate-none');
    expect(
      rebootRow?.querySelector(
        '[class*="shadow-[0_0_8px_color-mix(in_oklab,var(--warning)_50%,transparent)]"]'
      )
    ).not.toBeNull();
  });

  it('retains the last verified snapshot when a refresh response is invalid', async () => {
    vi.useFakeTimers();
    vi.mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => mockSnapshot,
      } as Response)
      .mockResolvedValue({
        ok: false,
        json: async () => null,
      } as Response);

    await act(async () => {
      render(<UpdateWidget />);
    });
    expect(screen.getByText('Updates')).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3600000);
    });

    expect(screen.getByText('Updates')).toBeInTheDocument();
    expect(screen.getByText('Security')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('handles fetch errors silently', async () => {
    vi.mocked(global.fetch).mockRejectedValueOnce(new Error('API Error'));

    const { container } = render(<UpdateWidget />);

    await act(async () => {
      // Allow any pending promises to flush
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.firstChild).toBeNull();
  });
});
