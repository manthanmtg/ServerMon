import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import InstanceFormDialog, { type InstanceFormValues } from './InstanceFormDialog';

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

const instance = {
  id: 'inst-1',
  name: 'Primary',
  slug: 'primary',
  baseUrl: 'http://127.0.0.1:3000',
  apiKeyMasked: '••••1234',
  enabled: true,
  notes: 'note',
  containerName: 'c1',
  deployment: null,
  lastHealthAt: null,
  lastHealthy: null,
  lastError: null,
  createdAt: '2026-12-04T00:00:00Z',
  updatedAt: '2026-12-04T00:00:00Z',
};

describe('InstanceFormDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('submits create values', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<InstanceFormDialog open onOpenChange={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Primary' } });
    fireEvent.change(screen.getByLabelText(/base url/i), {
      target: { value: 'http://127.0.0.1:3000' },
    });
    fireEvent.change(screen.getByLabelText(/^api key/i), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        {
          name: 'Primary',
          baseUrl: 'http://127.0.0.1:3000',
          apiKey: 'secret',
          notes: '',
          containerName: '',
        },
        null
      )
    );
  });

  it('prefills when editing and omits an unchanged API key', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<InstanceFormDialog open onOpenChange={() => {}} onSave={onSave} instance={instance} />);
    expect(screen.getByLabelText(/name/i)).toHaveValue('Primary');
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const values = onSave.mock.calls[0][0] as InstanceFormValues;
    expect(values.apiKey).toBe('');
    expect(values.name).toBe('Primary');
  });

  it('seeds the name from initialName in create mode', () => {
    render(
      <InstanceFormDialog open onOpenChange={() => {}} onSave={vi.fn()} initialName="Legacy" />
    );
    expect(screen.getByLabelText(/name/i)).toHaveValue('Legacy');
  });

  it('does not offer a connection test in create mode', () => {
    render(<InstanceFormDialog open onOpenChange={() => {}} onSave={vi.fn()} />);
    expect(
      screen.queryByRole('button', { name: /test saved connection/i })
    ).not.toBeInTheDocument();
  });

  it('tests the connection in edit mode and renders a healthy result', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ healthy: true }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(
      <InstanceFormDialog open onOpenChange={() => {}} onSave={vi.fn()} instance={instance} />
    );
    fireEvent.click(screen.getByRole('button', { name: /test saved connection/i }));
    expect(await screen.findByText('Connection healthy')).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/modules/waha/instances/inst-1/test');
  });

  it('disables the saved-connection test while a new API key is typed', () => {
    render(
      <InstanceFormDialog open onOpenChange={() => {}} onSave={vi.fn()} instance={instance} />
    );
    const button = screen.getByRole('button', { name: /test saved connection/i });
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute(
      'title',
      'Clear the API key field to test the stored connection'
    );
    fireEvent.change(screen.getByLabelText(/^api key/i), { target: { value: 'new-secret' } });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^api key/i), { target: { value: '' } });
    expect(button).toBeEnabled();
  });

  it('renders the error when the connection test request fails', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => ({ error: 'WAHA unreachable' }),
    }) as unknown as typeof fetch;
    render(
      <InstanceFormDialog open onOpenChange={() => {}} onSave={vi.fn()} instance={instance} />
    );
    fireEvent.click(screen.getByRole('button', { name: /test saved connection/i }));
    expect(await screen.findByText('WAHA unreachable')).toBeInTheDocument();
  });

  it('renders the error when the instance responds but is unhealthy', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ healthy: false, error: 'HTTP 503' }),
    }) as unknown as typeof fetch;
    render(
      <InstanceFormDialog open onOpenChange={() => {}} onSave={vi.fn()} instance={instance} />
    );
    fireEvent.click(screen.getByRole('button', { name: /test saved connection/i }));
    expect(await screen.findByText('HTTP 503')).toBeInTheDocument();
  });

  it('ignores initialName when editing an instance', () => {
    render(
      <InstanceFormDialog
        open
        onOpenChange={() => {}}
        onSave={vi.fn()}
        instance={instance}
        initialName="Legacy"
      />
    );
    expect(screen.getByLabelText(/name/i)).toHaveValue('Primary');
  });

  it('shows validation errors for missing fields', async () => {
    const onSave = vi.fn();
    render(<InstanceFormDialog open onOpenChange={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(await screen.findByText(/name is required/i)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('rejects an invalid base URL without saving', async () => {
    const onSave = vi.fn();
    render(<InstanceFormDialog open onOpenChange={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Primary' } });
    fireEvent.change(screen.getByLabelText(/base url/i), { target: { value: 'not-a-url' } });
    fireEvent.change(screen.getByLabelText(/^api key/i), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(await screen.findByText(/enter a valid url/i)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows a submit error when save fails and clears it on retry', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValue(undefined);
    render(<InstanceFormDialog open onOpenChange={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Primary' } });
    fireEvent.change(screen.getByLabelText(/base url/i), {
      target: { value: 'http://127.0.0.1:3000' },
    });
    fireEvent.change(screen.getByLabelText(/^api key/i), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(screen.queryByText('Network down')).not.toBeInTheDocument());
    expect(onSave).toHaveBeenCalledTimes(2);
  });
});
