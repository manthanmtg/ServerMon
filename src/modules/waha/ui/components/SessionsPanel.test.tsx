import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/toast';
import type { WahaInstanceDTO } from '@/modules/waha/types';
import SessionsPanel from './SessionsPanel';

const instance: WahaInstanceDTO = {
  id: 'inst-1',
  name: 'Primary',
  slug: 'primary',
  baseUrl: 'http://127.0.0.1:3000',
  apiKeyMasked: '••••1234',
  enabled: true,
  deployment: null,
  lastHealthAt: null,
  lastHealthy: null,
  lastError: null,
  createdAt: '',
  updatedAt: '',
};

const snapshot = {
  instanceId: 'inst-1',
  instanceName: 'Primary',
  baseUrl: 'http://127.0.0.1:3000',
  sessions: [
    { name: 'default', status: 'WORKING' },
    { name: 'sandbox', status: 'SCAN_QR', rawStatus: 'SCAN_QR_CODE' },
  ],
  container: { containerFound: true, state: 'running', status: 'Up 2 hours' },
  healthy: true,
  checkedAt: '2026-12-04T00:00:00Z',
};

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  global.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/sessions/actions')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ qr: 'data:image/png;base64,AAA' }),
      });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => snapshot });
  });
});

const renderPanel = () =>
  render(
    <ToastProvider>
      <SessionsPanel instance={instance} />
    </ToastProvider>
  );

describe('SessionsPanel', () => {
  it('renders sessions with status badges and container info', async () => {
    renderPanel();
    const region = screen.getByRole('region', { name: /sessions — primary/i });
    expect(region).toHaveAttribute('aria-busy', 'true');
    const loadingStatus = screen.getByRole('status');
    expect(loadingStatus).toHaveTextContent('Loading sessions…');
    expect(loadingStatus).toHaveAttribute('aria-live', 'polite');

    expect(await screen.findByText('default')).toBeInTheDocument();
    expect(region).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByRole('list', { name: /whatsapp sessions/i })).toBeInTheDocument();
    expect(screen.getByText('sandbox')).toBeInTheDocument();
    expect(screen.getByText(/Up 2 hours/)).toBeInTheDocument();
  });

  it('sends a start action', async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /start default/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/sessions/actions'),
        expect.objectContaining({ method: 'POST' })
      )
    );
  });

  it('opens the QR dialog with the data URL', async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /show qr/i }));
    await waitFor(() => expect(screen.getByRole('img', { name: /qr code/i })).toBeInTheDocument());
  });

  it('shows an inline error and clears loading when the snapshot fails to load', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/sessions/actions')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
      }
      return Promise.resolve({
        ok: false,
        status: 500,
        json: async () => ({ error: 'WAHA unreachable' }),
      });
    });
    renderPanel();
    expect(await screen.findByText('WAHA unreachable')).toBeInTheDocument();
    expect(screen.queryByText('Loading sessions…')).not.toBeInTheDocument();
  });

  it('calls onClose from the header close button', async () => {
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <SessionsPanel instance={instance} onClose={onClose} />
      </ToastProvider>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes the panel with a toast when the instance was deleted (404)', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve({
        ok: false,
        status: 404,
        json: async () => ({ error: 'WAHA instance not found' }),
      })
    );
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <SessionsPanel instance={instance} onClose={onClose} />
      </ToastProvider>
    );
    expect(await screen.findByText('This instance was removed')).toBeInTheDocument();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not treat other failures as deletion', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve({
        ok: false,
        status: 500,
        json: async () => ({ error: 'WAHA unreachable' }),
      })
    );
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <SessionsPanel instance={instance} onClose={onClose} />
      </ToastProvider>
    );
    expect(await screen.findByText('WAHA unreachable')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('logs out after confirmation and reloads the snapshot', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/sessions/actions')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => snapshot });
    });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /log out default/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^log out$/i }));
    await waitFor(() => {
      const actionCalls = fetchMock.mock.calls.filter((c) =>
        String(c[0]).includes('/sessions/actions')
      );
      expect(actionCalls).toHaveLength(1);
      expect(JSON.parse(actionCalls[0]![1].body as string)).toMatchObject({
        session: 'default',
        action: 'logout',
      });
    });
    await waitFor(() => {
      const listCalls = fetchMock.mock.calls.filter(
        (c) => !String(c[0]).includes('/sessions/actions')
      );
      expect(listCalls.length).toBeGreaterThanOrEqual(2);
    });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^log out$/i })).not.toBeInTheDocument()
    );
  });

  it('treats an unparseable action response as a failure without reloading', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/sessions/actions')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => null });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => snapshot });
    });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /start default/i }));
    await waitFor(() => {
      const actionCalls = fetchMock.mock.calls.filter((c) =>
        String(c[0]).includes('/sessions/actions')
      );
      expect(actionCalls).toHaveLength(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const listCalls = fetchMock.mock.calls.filter(
      (c) => !String(c[0]).includes('/sessions/actions')
    );
    expect(listCalls).toHaveLength(1);
    expect(screen.getAllByText(/failed to start the session/i).length).toBeGreaterThan(0);
  });
});
