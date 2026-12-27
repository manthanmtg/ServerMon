import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import WahaPage from './WahaPage';

const fetchMock = vi.fn();

const jsonResponse = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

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

const snapshot = {
  instanceId: 'inst-1',
  instanceName: 'Primary',
  baseUrl: 'http://127.0.0.1:3000',
  sessions: [{ name: 'default', status: 'WORKING' }],
  container: { containerFound: false },
  healthy: true,
  checkedAt: '2026-12-04T00:00:00Z',
};

/** Mutable payload for the instances list endpoint so tests can force failures. */
let instancesPayload: { ok: boolean; status: number; body: unknown };
/** Mutable payload for the per-instance health test endpoint. */
let testEndpointPayload: { ok: boolean; status: number; body: unknown };

beforeEach(() => {
  vi.clearAllMocks();
  instancesPayload = { ok: true, status: 200, body: { instances } };
  testEndpointPayload = { ok: true, status: 200, body: { healthy: true } };
  fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/test')) {
      return Promise.resolve(jsonResponse(testEndpointPayload.body, testEndpointPayload.status));
    }
    if (url.includes('/sessions/actions')) {
      return Promise.resolve(jsonResponse({}));
    }
    if (url.includes('/sessions')) {
      return Promise.resolve(jsonResponse(snapshot));
    }
    if (init?.method === 'DELETE') {
      return Promise.resolve(jsonResponse({ message: 'Removed WAHA instance Primary' }));
    }
    if (init?.method === 'PATCH') {
      return Promise.resolve(jsonResponse({ instance: instances[0] }));
    }
    if (init?.method === 'POST') {
      return Promise.resolve(jsonResponse({ instance: instances[0] }, 201));
    }
    return Promise.resolve(jsonResponse(instancesPayload.body, instancesPayload.status));
  });
  global.fetch = fetchMock as unknown as typeof fetch;
});

const renderPage = () => render(<WahaPage />);

describe('WahaPage', () => {
  it('renders the instance list', async () => {
    renderPage();
    expect(await screen.findByText('Primary')).toBeInTheDocument();
    expect(screen.getByText('http://127.0.0.1:3000')).toBeInTheDocument();
  });

  it('opens the sessions panel when Sessions is clicked', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Sessions' }));
    expect(await screen.findByText(/Sessions — Primary/i)).toBeInTheDocument();
  });

  it('closes the sessions panel when Sessions is clicked again', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Sessions' }));
    expect(await screen.findByText(/Sessions — Primary/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sessions' }));
    expect(screen.queryByText(/Sessions — Primary/i)).not.toBeInTheDocument();
  });

  it('opens the dashboard via the API redirect target with noopener and noreferrer', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /dashboard/i }));
    expect(openSpy).toHaveBeenCalledWith(
      '/api/modules/waha/instances/inst-1/dashboard',
      '_blank',
      'noopener,noreferrer'
    );
  });

  it('encodes special characters in the instance id when opening the dashboard', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    instancesPayload = {
      ok: true,
      status: 200,
      body: { instances: [{ ...instances[0], id: 'inst/1?x=2' }] },
    };
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /dashboard/i }));
    expect(openSpy).toHaveBeenCalledWith(
      '/api/modules/waha/instances/inst%2F1%3Fx%3D2/dashboard',
      '_blank',
      'noopener,noreferrer'
    );
  });

  it('shows a retryable load error instead of the list and recovers on retry', async () => {
    instancesPayload = { ok: false, status: 500, body: { error: 'DB down' } };
    renderPage();
    const alert = await screen.findByTestId('instances-error');
    expect(alert).toHaveTextContent('DB down');
    instancesPayload = { ok: true, status: 200, body: { instances } };
    fireEvent.click(within(alert).getByRole('button', { name: /retry/i }));
    expect(await screen.findByText('Primary')).toBeInTheDocument();
    expect(screen.queryByTestId('instances-error')).not.toBeInTheDocument();
  });

  it('deletes a connected instance after confirmation, closes the panel, and refreshes', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Sessions' }));
    expect(await screen.findByText(/Sessions — Primary/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/The WAHA server itself is untouched\./i)).toBeInTheDocument();

    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' })
    );

    expect(await screen.findByText('Removed WAHA instance Primary')).toBeInTheDocument();
    await waitFor(() => {
      const deleteIndex = fetchMock.mock.calls.findIndex(
        (call) => String(call[0]).endsWith('/instances/inst-1') && call[1]?.method === 'DELETE'
      );
      expect(deleteIndex).toBeGreaterThan(-1);
      const refreshedAfterDelete = fetchMock.mock.calls.some(
        (call, index) =>
          index > deleteIndex &&
          String(call[0]).endsWith('/api/modules/waha/instances') &&
          !call[1]?.method
      );
      expect(refreshedAfterDelete).toBe(true);
    });
    expect(screen.queryByText(/Sessions — Primary/i)).not.toBeInTheDocument();
  });

  it('verifies a newly connected instance right after save', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect existing' }));
    fireEvent.change(await screen.findByLabelText(/name/i), { target: { value: 'New' } });
    fireEvent.change(screen.getByLabelText(/base url/i), {
      target: { value: 'http://127.0.0.1:3000' },
    });
    fireEvent.change(screen.getByLabelText(/^api key/i), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(await screen.findByText('Instance connected — healthy')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        (call) => String(call[0]).endsWith('/instances/inst-1/test') && call[1]?.method === 'POST'
      )
    ).toBe(true);
  });

  it('toasts an unreachable warning when the post-save verification fails', async () => {
    testEndpointPayload = { ok: true, status: 200, body: { healthy: false, error: 'HTTP 503' } };
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect existing' }));
    fireEvent.change(await screen.findByLabelText(/name/i), { target: { value: 'New' } });
    fireEvent.change(screen.getByLabelText(/base url/i), {
      target: { value: 'http://127.0.0.1:3000' },
    });
    fireEvent.change(screen.getByLabelText(/^api key/i), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(await screen.findByText('Connected but unreachable: HTTP 503')).toBeInTheDocument();
  });

  it('PATCHes null for cleared optional fields and omits enabled on edit save', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(
        (call) => String(call[0]).endsWith('/instances/inst-1') && call[1]?.method === 'PATCH'
      );
      expect(patchCall).toBeDefined();
      const body = JSON.parse(patchCall![1].body as string);
      expect(body.notes).toBeNull();
      expect(body.containerName).toBeNull();
      expect(body).not.toHaveProperty('enabled');
    });
  });

  it('queues a deploy retry for a managed pending instance', async () => {
    instancesPayload = {
      ok: true,
      status: 200,
      body: {
        instances: [
          {
            ...instances[0],
            deployment: { managed: true, port: 3000, status: 'pending', logs: [] },
          },
        ],
      },
    };
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /^deploy$/i }));
    expect(await screen.findByText('Deploy queued')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        (call) => String(call[0]).endsWith('/instances/inst-1/deploy') && call[1]?.method === 'POST'
      )
    ).toBe(true);
  });

  it('shows a destructive toast when the deploy retry fails', async () => {
    instancesPayload = {
      ok: true,
      status: 200,
      body: {
        instances: [
          {
            ...instances[0],
            deployment: { managed: true, port: 3000, status: 'failed', logs: [] },
          },
        ],
      },
    };
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/deploy') && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ error: 'Docker unreachable' }, 502));
      }
      return Promise.resolve(jsonResponse(instancesPayload.body, instancesPayload.status));
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /^deploy$/i }));
    expect(await screen.findByText('Failed to queue deploy')).toBeInTheDocument();
    expect(screen.getByText('Docker unreachable')).toBeInTheDocument();
  });
});
