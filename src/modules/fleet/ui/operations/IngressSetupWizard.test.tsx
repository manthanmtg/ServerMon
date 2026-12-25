import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { IngressSetupWizard } from './IngressSetupWizard';

const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn() }),
  usePathname: () => '/fleet/setup',
  useSearchParams: () => new URLSearchParams(),
}));

function typeInto(el: HTMLElement, value: string) {
  act(() => {
    fireEvent.change(el, { target: { value } });
  });
}

async function renderLoaded() {
  render(<IngressSetupWizard />);
  await waitFor(() => {
    expect(screen.queryByText('Loading existing configuration...')).toBeNull();
  });
}

describe('IngressSetupWizard', () => {
  beforeEach(() => {
    mockPush.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('mounts on step 1 (Hub URL)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ results: [] }) })
    );
    await renderLoaded();
    expect(screen.getByText('Cloud ingress setup')).toBeDefined();
    expect(screen.getByText('Verify reachability')).toBeDefined();
    expect(screen.getByPlaceholderText('example.com')).toBeDefined();
  });

  it('shows configured hub details instead of the setup wizard when FRP is already enabled', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/fleet/server') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            state: {
              enabled: true,
              runtimeState: 'running',
              bindPort: 7000,
              vhostHttpPort: 8080,
              vhostHttpsPort: 8443,
              subdomainHost: 'apps.example.com',
              configVersion: 4,
              activeConnections: 2,
              connectedNodeIds: ['node-1', 'node-2'],
            },
            envDefaults: {
              hubPublicUrl: 'https://apps.example.com',
              managedDir: '/etc/nginx/servermon',
              binaryPath: 'nginx',
            },
          }),
        });
      }
      if (url === '/api/fleet/nginx') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            state: {
              managed: true,
              managedDir: '/etc/nginx/servermon',
              binaryPath: 'nginx',
              runtimeState: 'running',
              managedServerNames: ['servermon.apps.example.com'],
              detectedConflicts: [],
            },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal('fetch', fetchMock);

    await renderLoaded();

    expect(screen.getByText('Hub ingress is configured')).toBeDefined();
    expect(screen.getByText('https://apps.example.com')).toBeDefined();
    expect(screen.getByText('FRP enabled')).toBeDefined();
    expect(screen.getByText('nginx managed')).toBeDefined();
    expect(screen.queryByText('Verify reachability')).toBeNull();
  });

  it('allows reopening the setup wizard from the configured hub view', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url === '/api/fleet/server') {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              state: {
                enabled: true,
                runtimeState: 'running',
                bindPort: 7000,
                vhostHttpPort: 8080,
                subdomainHost: 'apps.example.com',
                connectedNodeIds: [],
              },
              envDefaults: { hubPublicUrl: 'https://apps.example.com' },
            }),
          });
        }
        if (url === '/api/fleet/nginx') {
          return Promise.resolve({ ok: true, json: async () => ({ state: { managed: true } }) });
        }
        return Promise.resolve({ ok: true, json: async () => ({}) });
      })
    );

    await renderLoaded();

    await act(async () => {
      fireEvent.click(screen.getByText('Reconfigure ingress'));
    });

    expect(screen.getByText('Cloud ingress setup')).toBeDefined();
    expect(screen.getByText('Verify reachability')).toBeDefined();
  });

  it('advances step 1 -> 2 when Next is clicked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ results: [] }) })
    );
    await renderLoaded();
    typeInto(screen.getByPlaceholderText('example.com'), 'example.com');
    await act(async () => {
      fireEvent.click(screen.getByText('Next'));
    });
    await waitFor(() => {
      expect(screen.getByText('Test permissions')).toBeDefined();
    });
    expect(screen.getByPlaceholderText('/etc/nginx/servermon')).toBeDefined();
  });

  it('Check DNS button on step 4 calls the preflight fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [
          {
            id: 'dns.publicHostname',
            label: 'DNS resolves for public hostname',
            status: 'pass',
            detail: 'records: 1.2.3.4',
          },
          { id: 'frp.binaryPresent', label: 'FRP binary', status: 'skip' },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await renderLoaded();

    // Step 1 -> 2
    await act(async () => {
      fireEvent.click(screen.getByText('Next'));
    });
    // Step 2 -> 3
    await waitFor(() => {
      expect(screen.getByText('Test permissions')).toBeDefined();
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Next'));
    });
    // Step 3 -> 4
    await waitFor(() => {
      expect(screen.getByLabelText('TLS provider')).toBeDefined();
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Next'));
    });

    await waitFor(() => {
      expect(screen.getByText('Check DNS')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Check DNS'));
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/fleet/server/preflight',
        expect.objectContaining({ method: 'POST' })
      );
    });
    // Filtered: only dns.* results shown
    await waitFor(() => {
      expect(screen.getByText('DNS resolves for public hostname')).toBeDefined();
    });
  });

  it('Complete setup calls PATCH /api/fleet/server and PATCH /api/fleet/nginx', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/fleet/server/preflight') {
        return Promise.resolve({ ok: true, json: async () => ({ results: [] }) });
      }
      if (url === '/api/fleet/server') {
        return Promise.resolve({ ok: true, json: async () => ({ state: {} }) });
      }
      if (url === '/api/fleet/nginx') {
        return Promise.resolve({ ok: true, json: async () => ({ state: {} }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal('fetch', fetchMock);

    await renderLoaded();

    // Fill subdomain on step 1
    typeInto(screen.getByPlaceholderText('example.com'), 'example.com');

    // Step 1 -> 2
    await act(async () => {
      fireEvent.click(screen.getByText('Next'));
    });
    // Step 2 -> 3
    await waitFor(() => {
      expect(screen.getByText('Test permissions')).toBeDefined();
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Next'));
    });
    // Step 3 -> 4
    await waitFor(() => {
      expect(screen.getByLabelText('TLS provider')).toBeDefined();
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Next'));
    });

    await waitFor(() => {
      expect(screen.getByText('Complete setup')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Complete setup'));
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/fleet/server',
        expect.objectContaining({ method: 'PATCH' })
      );
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/fleet/nginx',
      expect.objectContaining({ method: 'PATCH' })
    );

    // Body check for /api/fleet/server
    const serverCall = fetchMock.mock.calls.find(
      (c: unknown[]) =>
        c[0] === '/api/fleet/server' &&
        typeof c[1] === 'object' &&
        c[1] !== null &&
        'method' in c[1] &&
        c[1].method === 'PATCH'
    ) as [string, { body: string }];
    const serverBody = JSON.parse(serverCall[1].body);
    expect(serverBody.subdomainHost).toBe('example.com');
    expect(serverBody.bindPort).toBe(7000);

    // Body check for /api/fleet/nginx
    const nginxCall = fetchMock.mock.calls.find(
      (c: unknown[]) =>
        c[0] === '/api/fleet/nginx' && typeof c[1] === 'object' && c[1] !== null && 'body' in c[1]
    ) as [string, { body: string }];
    const nginxBody = JSON.parse(nginxCall[1].body);
    expect(nginxBody.managed).toBe(true);
    expect(nginxBody.managedDir).toBe('/etc/nginx/servermon');
    expect(nginxBody.binaryPath).toBe('nginx');

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/fleet');
    });
  });

  it('shows ACME email when letsencrypt is selected and info boxes for other providers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ results: [] }) })
    );
    await renderLoaded();

    await act(async () => {
      fireEvent.click(screen.getByText('Next'));
    });
    await waitFor(() => {
      expect(screen.getByText('Test permissions')).toBeDefined();
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Next'));
    });

    await waitFor(() => {
      expect(screen.getByLabelText('TLS provider')).toBeDefined();
    });

    // Default provider is letsencrypt -> email input visible
    expect(screen.getByPlaceholderText('admin@example.com')).toBeDefined();

    // Switch to manual
    act(() => {
      fireEvent.change(screen.getByLabelText('TLS provider'), { target: { value: 'manual' } });
    });
    expect(screen.getByText(/Certificates expected under/i)).toBeDefined();

    // Switch to reverse_proxy
    act(() => {
      fireEvent.change(screen.getByLabelText('TLS provider'), {
        target: { value: 'reverse_proxy' },
      });
    });
    expect(screen.getByText(/Upstream reverse proxy handles TLS/i)).toBeDefined();
  });

  it('surfaces an error alert with retry when initial server config returns non-OK', async () => {
    let attempts = 0;
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/fleet/server') {
        attempts += 1;
        if (attempts === 1) {
          return Promise.resolve({
            ok: false,
            status: 503,
            json: async () => ({ error: 'Fleet state unavailable' }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({
            state: { enabled: false, subdomainHost: 'recovered.example.com' },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal('fetch', fetchMock);

    await renderLoaded();

    expect(screen.getByRole('alert').textContent).toContain('Fleet state unavailable');
    const retryButton = screen.getByRole('button', { name: 'Retry' });

    await act(async () => {
      fireEvent.click(retryButton);
    });

    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
    expect(screen.getByDisplayValue('recovered.example.com')).toBeDefined();
  });

  it('surfaces an error alert when initial server config fetch rejects', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network offline')));

    await renderLoaded();

    expect(screen.getByRole('alert').textContent).toContain('Network offline');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined();
  });
});
