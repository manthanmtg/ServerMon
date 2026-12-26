import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NginxHostWizard } from './NginxHostWizard';

describe('NginxHostWizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        result: {
          ok: true,
          path: '/etc/nginx/servermon/app.conf',
          output: 'syntax is ok',
        },
      }),
    });
  });

  it('previews and submits a direct guided host', async () => {
    const onCreated = vi.fn();
    render(<NginxHostWizard onCreated={onCreated} />);

    expect(screen.queryByLabelText('Domain')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }));

    fireEvent.change(screen.getByLabelText('Domain'), { target: { value: 'app.example.com' } });
    fireEvent.change(screen.getByLabelText('File name'), { target: { value: 'app.conf' } });
    fireEvent.change(screen.getByLabelText('Upstream port'), { target: { value: '8912' } });

    expect(screen.getByText('server_name app.example.com;', { exact: false })).toBeDefined();
    expect(screen.getByText(/^A\s+app/)).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Create host' }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(screen.getByRole('status')).toHaveTextContent('/etc/nginx/servermon/app.conf');
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/nginx/vhosts',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"domainPattern":"app.example.com"'),
      })
    );
  });

  it('shows wildcard DNS guidance', () => {
    render(<NginxHostWizard />);

    fireEvent.click(screen.getByRole('button', { name: 'Add host' }));
    fireEvent.change(screen.getByLabelText('Domain'), {
      target: { value: '*.apps.example.com' },
    });

    expect(screen.getByText(/^A\s+\*\.apps/)).toBeDefined();
    expect(screen.getByText(/Wildcard DNS does not cover apps.example.com/)).toBeDefined();
  });

  it('submits raw managed config mode', async () => {
    render(<NginxHostWizard />);

    const toggleButton = screen.getByRole('button', { name: 'Add host' });
    expect(toggleButton).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggleButton);
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(document.getElementById('nginx-host-wizard-panel')).toBeInTheDocument();

    const modeGroup = screen.getByRole('group', { name: 'Host configuration mode' });
    expect(modeGroup).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guided' })).toHaveAttribute('aria-pressed', 'true');
    const rawButton = screen.getByRole('button', { name: 'Raw config' });
    expect(rawButton).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(rawButton);
    expect(rawButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Guided' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.change(screen.getByLabelText('File name'), { target: { value: 'wildcard.conf' } });
    fireEvent.change(screen.getByLabelText('Raw config'), {
      target: { value: 'server { listen 80; server_name *.apps.example.com; }' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create host' }));

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/modules/nginx/vhosts',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"mode":"raw"'),
        })
      )
    );
  });

  it('surfaces HTTP status when host creation returns a non-JSON error', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    });

    render(<NginxHostWizard />);

    fireEvent.click(screen.getByRole('button', { name: 'Add host' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create host' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('HTTP 502'));
  });
});
