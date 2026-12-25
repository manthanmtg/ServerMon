import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import OrcaPage from './OrcaPage';

function readySnapshot() {
  return {
    mode: 'managed',
    guided: false,
    host: 'lab-host',
    user: 'developer',
    status: 'ready',
    version: '1.0.0',
    required: '1.0.0',
    packageType: 'deb',
    port: 4100,
    service: 'active',
    autostart: 'enabled',
    client: 'https://orca.example.org',
    http: true,
    rpc: true,
    latency: 12,
    arch: 'x64',
    profile: '/home/developer/.orca',
    executable: '/usr/bin/orca',
    providerPaths: {},
    connections: 0,
    errors: 0,
    operations: [],
    runtime: { pid: 1234, cpu: 1.2, memoryMiB: 128, uptime: '2h' },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('OrcaPage', () => {
  it('shows a loading status while fetching the initial snapshot', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {}))
    );
    render(<OrcaPage />);
    expect(screen.getByRole('status')).toHaveTextContent('Checking Orca…');
  });

  it('falls back to a clear error message on non-JSON error responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<html>Bad Gateway</html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        })
      )
    );
    render(<OrcaPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Request failed.');
  });

  it('shows styled empty state for paired devices and clears copy notice after timeout', async () => {
    const fetcher = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return Promise.resolve(Response.json({ devices: [] }));
      }
      return Promise.resolve(Response.json(readySnapshot()));
    });
    vi.stubGlobal('fetch', fetcher);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<OrcaPage />);
    await screen.findByText('lab-host');

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'List devices' }));
    const emptyState = await screen.findByText('No paired devices.');
    expect(emptyState).toHaveClass('text-muted-foreground');

    fireEvent.click(screen.getByRole('button', { name: 'Diagnostics' }));
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy diagnostics' }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.getByRole('button', { name: 'Copy diagnostics' })).toBeInTheDocument();
  });

  it('disables the refresh button while a refresh request is in flight', async () => {
    let resolveRefresh: ((value: Response) => void) | undefined;
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json(readySnapshot()))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRefresh = resolve;
          })
      );
    vi.stubGlobal('fetch', fetcher);

    render(<OrcaPage />);
    await screen.findByText('lab-host');

    const refreshButton = screen.getByRole('button', { name: 'Refresh status' });
    await waitFor(() => expect(refreshButton).not.toBeDisabled());

    fireEvent.click(refreshButton);
    expect(refreshButton).toBeDisabled();

    await act(async () => {
      resolveRefresh?.(Response.json(readySnapshot()));
      await Promise.resolve();
    });
    await waitFor(() => expect(refreshButton).not.toBeDisabled());
  });

  it('exposes accessible view navigation, hides decorative icons, and lists paired devices semantically', async () => {
    const fetcher = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return Promise.resolve(
          Response.json({
            devices: [{ deviceId: 'abcdef1234567890', scope: 'workspace', lastSeenAt: null }],
          })
        );
      }
      return Promise.resolve(Response.json(readySnapshot()));
    });
    vi.stubGlobal('fetch', fetcher);

    render(<OrcaPage />);
    await screen.findByText('lab-host');

    const nav = screen.getByRole('navigation', { name: 'Orca views' });
    expect(nav).toBeInTheDocument();
    expect(nav.querySelectorAll('svg')).toHaveLength(5);
    for (const svg of nav.querySelectorAll('svg')) {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
    }

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'List devices' }));

    const list = await screen.findByRole('list', { name: 'Paired devices' });
    expect(list).toHaveTextContent('workspace · abcdef12 · Unused offer');
    expect(list.querySelectorAll('li')).toHaveLength(1);
  });
});
