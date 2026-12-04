import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/toast';
import type { WahaInstanceDTO } from '@/modules/waha/types';
import SessionsPanel from './SessionsPanel';

const instance: WahaInstanceDTO = {
  id: 'inst-1', name: 'Primary', slug: 'primary', baseUrl: 'http://127.0.0.1:3000',
  apiKeyMasked: '••••1234', enabled: true, deployment: null,
  lastHealthAt: null, lastHealthy: null, lastError: null,
  createdAt: '', updatedAt: '',
};

const snapshot = {
  instanceId: 'inst-1', instanceName: 'Primary', baseUrl: 'http://127.0.0.1:3000',
  sessions: [
    { name: 'default', status: 'WORKING' },
    { name: 'sandbox', status: 'SCAN_QR', rawStatus: 'SCAN_QR_CODE' },
  ],
  container: { containerFound: true, state: 'running', status: 'Up 2 hours' },
  healthy: true, checkedAt: '2026-12-04T00:00:00Z',
};

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  global.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/sessions/actions')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ qr: 'data:image/png;base64,AAA' }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => snapshot });
  });
});

const renderPanel = () => render(<ToastProvider><SessionsPanel instance={instance} /></ToastProvider>);

describe('SessionsPanel', () => {
  it('renders sessions with status badges and container info', async () => {
    renderPanel();
    expect(await screen.findByText('default')).toBeInTheDocument();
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
});
