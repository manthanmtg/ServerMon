import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import InstanceFormDialog, { type InstanceFormValues } from './InstanceFormDialog';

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
