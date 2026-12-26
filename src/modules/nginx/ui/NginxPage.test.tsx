import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import NginxPage from './NginxPage';

const mockNginxSnapshot = {
  status: {
    running: true,
    pid: 1234,
    version: '1.18.0',
    configPath: '/etc/nginx/nginx.conf',
  },
  summary: {
    totalVhosts: 2,
    sslVhosts: 1,
  },
  connections: {
    active: 10,
    reading: 1,
    writing: 2,
    waiting: 7,
  },
  virtualHosts: [
    {
      name: 'example.com',
      serverNames: ['example.com', 'www.example.com'],
      listenPorts: [80, 443],
      sslEnabled: true,
      enabled: true,
      root: '/var/www/example',
      filename: '/etc/nginx/sites-enabled/example.com',
      raw: 'server { listen 80; ... }',
    },
    {
      name: 'api.example.com',
      serverNames: ['api.example.com'],
      listenPorts: [80],
      sslEnabled: false,
      enabled: false,
      root: '/var/www/api',
      filename: '/etc/nginx/sites-enabled/api.example.com',
    },
  ],
  source: 'live',
};

describe('NginxPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve({
        ok: true,
        json: async () => mockNginxSnapshot,
      })
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders loading state initially', async () => {
    // Mock fetch to delay resolution
    let resolveFetch: (value: Response) => void;
    global.fetch = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    await act(async () => {
      render(<NginxPage />);
    });

    await waitFor(() => expect(screen.getByTestId('skeleton-card-0')).toBeDefined());

    await act(async () => {
      resolveFetch({ ok: true, json: async () => mockNginxSnapshot } as Response);
    });

    await waitFor(() => expect(screen.queryByTestId('page-skeleton')).toBeNull(), {
      timeout: 5000,
    });
  });

  it('renders status and summary cards', async () => {
    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Nginx Version'));
    expect(screen.getByText('Running')).toBeDefined();
    expect(screen.getByText('PID: 1234')).toBeDefined();
    expect(screen.getByText('v1.18.0')).toBeDefined();

    // Use more specific selectors for stat cards to avoid matching table headers
    const vhostsLabel = screen
      .getAllByText('Virtual Hosts')
      .find((el) => el.tagName === 'P') as HTMLElement;
    const sslLabel = screen.getByText('SSL Enabled') as HTMLElement;

    expect(
      within(vhostsLabel.closest('div') as HTMLElement).getAllByText('2').length
    ).toBeGreaterThan(0);
    expect(within(sslLabel.closest('div') as HTMLElement).getAllByText('1').length).toBeGreaterThan(
      0
    );
  });

  it('renders live connections', async () => {
    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Live Connections'));

    const connectionsCard = screen
      .getByText('Live Connections')
      .closest('.rounded-xl') as HTMLElement;
    expect(within(connectionsCard).getAllByText('10').length).toBeGreaterThan(0);
    expect(within(connectionsCard).getAllByText('1').length).toBeGreaterThan(0);
    expect(within(connectionsCard).getAllByText('2').length).toBeGreaterThan(0);
    expect(within(connectionsCard).getAllByText('7').length).toBeGreaterThan(0);
  });

  it('renders virtual hosts list', async () => {
    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getAllByText('Virtual Hosts').length > 1);
    expect(screen.getByText('example.com')).toBeDefined();
    expect(screen.getAllByText('api.example.com').length).toBeGreaterThan(0);
    expect(screen.getByText('example.com, www.example.com')).toBeDefined();
  });

  it('exposes virtual host disclosure state to assistive technology', async () => {
    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /example\.com/ }).length).toBeGreaterThan(0)
    );

    const disclosure = screen.getAllByRole('button', { name: /example\.com/ })[0];
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');

    const detailsId = disclosure.getAttribute('aria-controls');
    expect(detailsId).toBeTruthy();

    fireEvent.click(disclosure);

    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(detailsId as string)).toBeDefined();
  });

  it('prefers configured server_name as the visible host label', async () => {
    const readableSnapshot = {
      ...mockNginxSnapshot,
      summary: { ...mockNginxSnapshot.summary, totalVhosts: 1 },
      virtualHosts: [
        {
          name: 'server-block-app',
          serverNames: ['servermon.apps.example.com', 'www.servermon.apps.example.com'],
          listenPorts: [443],
          sslEnabled: true,
          enabled: true,
          root: '/var/www/servermon',
          filename: '/etc/nginx/sites-available/servermon-app.conf',
          raw: 'server { listen 443 ssl; server_name servermon.apps.example.com www.servermon.apps.example.com; }',
        },
      ],
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => readableSnapshot,
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('servermon.apps.example.com'));
    fireEvent.click(screen.getByText('servermon.apps.example.com'));
    expect(screen.getByText('Hostnames:')).toBeDefined();
    expect(
      screen.getAllByText('servermon.apps.example.com, www.servermon.apps.example.com').length
    ).toBeGreaterThan(0);
  });

  it('renders loaded config details for managed wildcard TLS hosts', async () => {
    const detailedSnapshot = {
      ...mockNginxSnapshot,
      summary: { ...mockNginxSnapshot.summary, totalVhosts: 1, sslVhosts: 1 },
      virtualHosts: [
        {
          id: '/etc/nginx/servermon/wildcard.conf::0',
          name: 'wildcard.conf',
          filename: '/etc/nginx/servermon/wildcard.conf',
          sourcePath: '/etc/nginx/servermon/wildcard.conf',
          sourceLine: 1,
          loaded: true,
          managed: true,
          primaryServerName: '*.apps.example.com',
          wildcard: true,
          serverNames: ['*.apps.example.com'],
          listenPorts: ['443 ssl'],
          listen: [{ value: '443 ssl', port: 443, ssl: true, http2: false, defaultServer: false }],
          tls: {
            enabled: true,
            certificate: '/etc/letsencrypt/live/apps.example.com/fullchain.pem',
            certificateKey: '/etc/letsencrypt/live/apps.example.com/privkey.pem',
            certbotManaged: true,
          },
          sslEnabled: true,
          enabled: true,
          root: '',
          proxyPass: 'http://127.0.0.1:8080',
          locations: [
            {
              path: '/',
              proxyPass: 'http://127.0.0.1:8080',
              directives: { proxy_read_timeout: '300s' },
            },
          ],
          redirects: [
            {
              code: 301,
              target: 'https://$host$request_uri',
              raw: 'return 301 https://$host$request_uri;',
            },
          ],
          warnings: [],
          raw: 'server { listen 443 ssl; server_name *.apps.example.com; }',
        },
      ],
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => detailedSnapshot,
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getAllByText('*.apps.example.com').length > 0);
    fireEvent.click(screen.getAllByText('*.apps.example.com')[0]);

    expect(screen.getByText('Wildcard')).toBeDefined();
    expect(screen.getByText('Loaded')).toBeDefined();
    expect(screen.getByText('Managed')).toBeDefined();
    expect(screen.getByText('TLS certificate:')).toBeDefined();
    expect(screen.getByText('/etc/letsencrypt/live/apps.example.com/fullchain.pem')).toBeDefined();
    expect(screen.getByText('TLS key:')).toBeDefined();
    expect(screen.getByText('/etc/letsencrypt/live/apps.example.com/privkey.pem')).toBeDefined();
    expect(screen.getByText('Source:')).toBeDefined();
    expect(screen.getByText('/etc/nginx/servermon/wildcard.conf:1')).toBeDefined();
    expect(screen.getByText('Redirects:')).toBeDefined();
    expect(screen.getByText('301 -> https://$host$request_uri')).toBeDefined();
    expect(screen.getByText('Locations:')).toBeDefined();
    expect(screen.getByText('/ -> http://127.0.0.1:8080')).toBeDefined();
  });

  it('expands virtual host details', async () => {
    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('example.com'));
    fireEvent.click(screen.getByText('example.com'));

    expect(screen.getByText('Listen:')).toBeDefined();
    expect(screen.getByText('80, 443')).toBeDefined();
    expect(screen.getByText('Root:')).toBeDefined();
    expect(screen.getByText('/var/www/example')).toBeDefined();
    expect(screen.getByText('View config')).toBeDefined();
  });

  it('shows config in details', async () => {
    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('example.com'));
    fireEvent.click(screen.getByText('example.com'));

    const summary = screen.getByText('View config');
    expect(summary).toBeDefined();
    expect(screen.getByText('server { listen 80; ... }')).toBeDefined();
  });

  it('performs config test successfully', async () => {
    const testMock = { success: true, output: 'syntax is ok' };
    vi.mocked(global.fetch).mockImplementation((url) => {
      const urlString = url.toString();
      if (urlString === '/api/modules/nginx/test') {
        return Promise.resolve({ ok: true, json: async () => testMock } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockNginxSnapshot,
      } as unknown as Response);
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Test Config'));
    fireEvent.click(screen.getByText('Test Config'));

    await waitFor(() => screen.getByText('Config test passed'));
    expect(screen.getByRole('status')).toHaveTextContent('Config test passed');
    expect(screen.getByText('syntax is ok')).toBeDefined();
  });

  it('performs reload successfully', async () => {
    const reloadMock = { success: true, output: 'reloaded successfully' };
    vi.mocked(global.fetch).mockImplementation((url) => {
      const urlString = url.toString();
      if (urlString === '/api/modules/nginx/reload') {
        return Promise.resolve({ ok: true, json: async () => reloadMock } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockNginxSnapshot,
      } as unknown as Response);
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Reload Nginx'));
    fireEvent.click(screen.getByText('Reload Nginx'));

    await waitFor(() => screen.getByText('reloaded successfully'));
    expect(screen.getByRole('status')).toHaveTextContent('reloaded successfully');
  });

  it('manual refresh works', async () => {
    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Refresh'));
    await act(async () => {
      fireEvent.click(screen.getByText('Refresh'));
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  describe('Polling', () => {
    it('automatically polls for updates', async () => {
      vi.useFakeTimers();
      render(<NginxPage />);

      // Advance enough for initial fetch and loading to finish
      await act(async () => vi.advanceTimersByTimeAsync(100));

      vi.mocked(global.fetch).mockClear();

      // Advance 15 seconds for polling
      await act(async () => vi.advanceTimersByTimeAsync(16000));
      expect(global.fetch).toHaveBeenCalled();

      vi.useRealTimers();
    });
  });

  it('handles test failure', async () => {
    vi.mocked(global.fetch).mockImplementation((url) => {
      const urlString = url.toString();
      if (urlString === '/api/modules/nginx/test') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Syntax error on line 10' }),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockNginxSnapshot,
      } as unknown as Response);
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Test Config'));
    await act(async () => {
      fireEvent.click(screen.getByText('Test Config'));
    });

    await waitFor(() => screen.getByText('Config test failed'));
    expect(screen.getByRole('alert')).toHaveTextContent('Config test failed');
  });

  it('handles reload failure', async () => {
    vi.mocked(global.fetch).mockImplementation((url) => {
      const urlString = url.toString();
      if (urlString === '/api/modules/nginx/reload') {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: 'Reload failed' }),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockNginxSnapshot,
      } as unknown as Response);
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Reload Nginx'));
    await act(async () => {
      fireEvent.click(screen.getByText('Reload Nginx'));
    });

    await waitFor(() => expect(screen.getByText(/Reload failed|Request failed/i)).toBeDefined());
  });

  it('renders empty vhosts state', async () => {
    const emptySnapshot = { ...mockNginxSnapshot, virtualHosts: [] };
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => emptySnapshot,
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('No virtual hosts found'));
  });

  it('renders status correctly when stopped', async () => {
    const stoppedSnapshot = {
      ...mockNginxSnapshot,
      status: { ...mockNginxSnapshot.status, running: false, pid: 0 },
    };
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => stoppedSnapshot,
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Stopped'));
    expect(
      within(screen.getByText('Stopped').closest('.flex') as HTMLElement).getByText('PID: 0')
    ).toBeDefined();
  });

  it('handles non-JSON error responses on config test gracefully', async () => {
    vi.mocked(global.fetch).mockImplementation((url) => {
      const urlString = url.toString();
      if (urlString === '/api/modules/nginx/test') {
        return Promise.resolve({
          ok: false,
          status: 502,
          json: async () => {
            throw new SyntaxError('Unexpected token <');
          },
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockNginxSnapshot,
      } as unknown as Response);
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Test Config'));
    await act(async () => {
      fireEvent.click(screen.getByText('Test Config'));
    });

    await waitFor(() => screen.getByText('Config test failed (HTTP 502)'));
  });

  it('rejects malformed payloads on reload', async () => {
    vi.mocked(global.fetch).mockImplementation((url) => {
      const urlString = url.toString();
      if (urlString === '/api/modules/nginx/reload') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ unexpected: true }),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockNginxSnapshot,
      } as unknown as Response);
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Reload Nginx'));
    await act(async () => {
      fireEvent.click(screen.getByText('Reload Nginx'));
    });

    await waitFor(() => screen.getByText('Unexpected response format'));
  });

  it('shows a non-blocking banner when refresh fails with cached snapshot data', async () => {
    let shouldFail = false;
    vi.mocked(global.fetch).mockImplementation(() => {
      if (shouldFail) {
        return Promise.resolve({
          ok: false,
          status: 503,
          json: async () => ({ error: 'Service Unavailable' }),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockNginxSnapshot,
      } as unknown as Response);
    });

    await act(async () => {
      render(<NginxPage />);
    });
    await waitFor(() => screen.getByText('Refresh'));

    shouldFail = true;
    await act(async () => {
      fireEvent.click(screen.getByText('Refresh'));
    });

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Failed to refresh Nginx status: Request failed with 503'
      )
    );
    expect(screen.getByText('example.com')).toBeDefined();

    shouldFail = false;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('renders an error card with retry when initial load fails', async () => {
    vi.resetModules();
    const { default: IsolatedNginxPage } = await import('./NginxPage');

    let shouldFail = true;
    global.fetch = vi.fn().mockImplementation(() => {
      if (shouldFail) {
        return Promise.resolve({
          ok: false,
          status: 500,
          json: async () => ({ error: 'Internal Server Error' }),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => mockNginxSnapshot,
      } as unknown as Response);
    });

    await act(async () => {
      render(<IsolatedNginxPage />);
    });

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Unable to load Nginx status')
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Request failed with 500');

    shouldFail = false;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });

    await waitFor(() => screen.getByText('Nginx Version'));
  });
});
