import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/toast';
import WahaPage from './WahaPage';

const instances = [
  {
    id: 'inst-1',
    name: 'Primary',
    slug: 'primary',
    baseUrl: 'http://127.0.0.1:3000',
    apiKeyMasked: '••••1234',
    enabled: true,
    deployment: null,
    lastHealthAt: null,
    lastHealthy: true,
    lastError: null,
    createdAt: '',
    updatedAt: '',
  },
];

beforeEach(() => {
  global.fetch = vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/sessions/actions')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    }
    if (url.includes('/sessions')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          instanceId: 'inst-1',
          instanceName: 'Primary',
          baseUrl: 'http://127.0.0.1:3000',
          sessions: [{ name: 'default', status: 'WORKING' }],
          container: { containerFound: false },
          healthy: true,
          checkedAt: '2026-12-04T00:00:00Z',
        }),
      });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ instances }) });
  }) as unknown as typeof fetch;
});

const renderPage = () =>
  render(
    <ToastProvider>
      <WahaPage />
    </ToastProvider>
  );

describe('WahaPage', () => {
  it('renders the instance list', async () => {
    renderPage();
    expect(await screen.findByText('Primary')).toBeInTheDocument();
    expect(screen.getByText('http://127.0.0.1:3000')).toBeInTheDocument();
  });

  it('opens the sessions panel when Sessions is clicked', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /sessions/i }));
    expect(await screen.findByText(/Sessions — Primary/i)).toBeInTheDocument();
  });

  it('opens the dashboard via the API redirect target', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /dashboard/i }));
    expect(openSpy).toHaveBeenCalledWith(
      '/api/modules/waha/instances/inst-1/dashboard',
      '_blank',
      'noopener'
    );
  });
});
