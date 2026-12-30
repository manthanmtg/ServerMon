import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { CertificateManager } from './CertificateManager';

describe('CertificateManager', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fetches routes and renders table with tls columns', async () => {
    const routes = [
      {
        _id: 'r1',
        name: 'App',
        domain: 'app.example.com',
        tlsStatus: 'active',
        tlsProvider: 'letsencrypt',
        tlsEnabled: true,
      },
      {
        _id: 'r2',
        name: 'Api',
        domain: 'api.example.com',
        tlsStatus: 'pending',
        tlsEnabled: true,
      },
    ];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ routes, total: routes.length }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<CertificateManager />);
    });

    await waitFor(() => {
      expect(screen.getByText('app.example.com')).toBeDefined();
    });
    expect(screen.getByText('api.example.com')).toBeDefined();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/fleet/routes?limit=200',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );

    // Renew buttons should be disabled in phase 1
    const renewButtons = screen.getAllByRole('button', { name: 'Renew' });
    expect(renewButtons.length).toBe(2);
    for (const b of renewButtons) {
      expect((b as HTMLButtonElement).disabled).toBe(true);
      expect(b.className).toContain('max-md:min-h-[44px]');
    }

    const table = screen.getByRole('table', { name: 'Certificate status' });
    expect(table.className).toContain('max-md:block');

    const headers = table.querySelectorAll('thead th');
    expect(headers).toHaveLength(4);
    headers.forEach((header) => {
      expect(header.getAttribute('scope')).toBe('col');
    });
    expect(table.querySelector('thead')?.className).toContain('max-md:sr-only');

    const row = table.querySelector('tbody tr');
    expect(row?.className).toContain('max-md:grid');
    expect(row?.querySelectorAll('td')[0]?.className).toContain('max-md:break-all');
    expect(row?.querySelectorAll('td')[2]?.className).toContain('max-md:break-words');
  });

  it('renders empty state when no routes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ routes: [], total: 0 }),
      })
    );

    await act(async () => {
      render(<CertificateManager />);
    });

    await waitFor(() => {
      expect(screen.getByText(/No routes configured yet/)).toBeDefined();
    });
  });

  it('stops loading on invalid payload and recovers on retry', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ routes: 'invalid' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          routes: [
            {
              _id: 'r1',
              name: 'App',
              domain: 'recovered.example.com',
              tlsStatus: 'active',
              tlsProvider: 'letsencrypt',
              tlsEnabled: true,
            },
          ],
          total: 1,
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<CertificateManager />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Invalid certificate routes response');
    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('recovered.example.com')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('surfaces server error message and retries malformed JSON failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Routes unavailable' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<CertificateManager />);

    expect((await screen.findByRole('alert')).textContent).toBe('Routes unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Invalid certificate routes response'
    );
  });

  it('retries transient 503 responses automatically', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Temporarily unavailable' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ routes: [], total: 0 }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<CertificateManager />);

    await waitFor(() => {
      expect(screen.getByText(/No routes configured yet/)).toBeDefined();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
