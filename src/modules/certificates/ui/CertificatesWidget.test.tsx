import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import CertificatesWidget from './CertificatesWidget';

const mockSnapshot = {
  source: 'live',
  summary: {
    total: 5,
    valid: 3,
    expiringSoon: 1,
    expired: 1,
    nearestExpiry: 5,
    nearestDomain: 'example.com',
  },
};

describe('CertificatesWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('renders loading state initially', () => {
    vi.mocked(global.fetch).mockReturnValue(new Promise(() => {})); // Never resolves
    render(<CertificatesWidget />);
    expect(screen.getByRole('status', { name: 'Loading certificates summary' })).toBeDefined();
  });

  it('renders certificate counts correctly', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => mockSnapshot,
    } as Response);

    await act(async () => {
      render(<CertificatesWidget />);
    });

    await waitFor(() => {
      expect(screen.getByText('Valid')).toBeDefined();
    });

    expect(screen.getByText('3')).toBeDefined(); // Valid
    expect(screen.getAllByText('1')).toHaveLength(2); // Expiring and Expired both have 1
    expect(screen.getByText('5')).toBeDefined(); // Total
  });

  it('renders nearest expiry warning', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => mockSnapshot,
    } as Response);

    await act(async () => {
      render(<CertificatesWidget />);
    });

    await waitFor(() => {
      expect(screen.getByText(/example.com: 5d until expiry/i)).toBeDefined();
    });
  });

  it('shows refresh error alert and recovers on retry', async () => {
    vi.mocked(global.fetch).mockRejectedValueOnce(new Error('Fetch failed'));

    await act(async () => {
      render(<CertificatesWidget />);
    });

    await waitFor(() => {
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.getByRole('alert')).toBeDefined();
      expect(
        screen.getByText(/Unable to refresh certificate data\. Showing the last known values\./)
      ).toBeDefined();
    });

    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...mockSnapshot,
        summary: { ...mockSnapshot.summary, total: 8, valid: 6 },
      }),
    } as Response);

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText('8')).toBeDefined();
      expect(screen.getByText('6')).toBeDefined();
    });
  });

  it('shows initial load error state honestly when no snapshot has loaded yet', async () => {
    vi.resetModules();
    const { default: FreshCertificatesWidget } = await import('./CertificatesWidget');
    vi.mocked(global.fetch).mockRejectedValueOnce(new Error('Fetch failed'));

    await act(async () => {
      render(<FreshCertificatesWidget />);
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeDefined();
      expect(screen.getByText('Unable to load certificate data.')).toBeDefined();
      expect(screen.getByText('Error')).toBeDefined();
      expect(screen.getAllByText('--')).toHaveLength(4);
    });
  });
});
