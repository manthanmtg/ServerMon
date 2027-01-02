import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { AlertChannelManager } from './AlertChannelManager';

describe('AlertChannelManager', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders existing channels after load', async () => {
    const channels = [
      {
        _id: 'c1',
        name: 'Ops Webhook',
        slug: 'ops-webhook',
        kind: 'webhook',
        config: { url: 'https://example.com/hook' },
        enabled: true,
        minSeverity: 'warn',
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (typeof url === 'string' && url.includes('/channels')) {
          return { ok: true, json: async () => ({ channels }) };
        }
        return { ok: true, json: async () => ({ subscriptions: [] }) };
      })
    );

    await act(async () => {
      render(<AlertChannelManager />);
    });

    await waitFor(() => {
      expect(screen.getByText('Ops Webhook')).toBeDefined();
    });
    expect(screen.getByText('webhook')).toBeDefined();

    const table = screen.getByRole('table', { name: 'Alert channels' });
    expect(table.className).toContain('max-md:block');

    const headers = table.querySelectorAll('thead th');
    expect(headers).toHaveLength(6);
    headers.forEach((header) => {
      expect(header.getAttribute('scope')).toBe('col');
    });
    expect(table.querySelector('thead')?.className).toContain('max-md:sr-only');
    expect(headers[5]?.textContent).toBe('Actions');

    const row = table.querySelector('tbody tr');
    expect(row?.className).toContain('max-md:grid');
    expect(row?.querySelector('th')?.getAttribute('scope')).toBe('row');
    expect(row?.querySelectorAll('td')[0]?.className).toContain('max-md:break-all');
    expect(screen.getByRole('button', { name: 'New channel' }).className).toContain(
      'max-md:min-h-[44px]'
    );
    expect(screen.getByRole('button', { name: 'Send test to Ops Webhook' }).className).toContain(
      'max-md:min-h-[44px]'
    );
    expect(screen.getByRole('button', { name: 'Edit' }).className).toContain('max-md:min-h-[44px]');
    expect(screen.getByRole('button', { name: 'Delete channel Ops Webhook' }).className).toContain(
      'max-md:min-h-[44px]'
    );
  });

  it('submits new webhook channel via POST', async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = typeof url === 'string' ? url : url.toString();
      if (init?.method === 'POST' && u.includes('/channels')) {
        return {
          ok: true,
          json: async () => ({ channel: { _id: 'new', name: 'X', slug: 'x' } }),
        };
      }
      if (u.includes('/channels')) {
        return { ok: true, json: async () => ({ channels: [] }) };
      }
      return { ok: true, json: async () => ({ subscriptions: [] }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<AlertChannelManager />);
    });

    await waitFor(() => {
      expect(screen.getByText('New channel')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('New channel'));
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ops' } });
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'ops' } });
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Webhook URL'), {
        target: { value: 'https://x.example.com' },
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Create channel'));
    });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            typeof url === 'string' &&
            url === '/api/fleet/alerts/channels' &&
            (init as RequestInit | undefined)?.method === 'POST'
        )
      ).toBe(true);
    });

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        typeof url === 'string' &&
        url === '/api/fleet/alerts/channels' &&
        (init as RequestInit | undefined)?.method === 'POST'
    );
    expect(postCall).toBeDefined();
    const body = JSON.parse((postCall![1] as RequestInit).body as string);
    expect(body.config).toEqual({ url: 'https://x.example.com', method: 'POST' });
  });

  it('sends test alert via POST /api/fleet/alerts/test', async () => {
    const channels = [
      {
        _id: 'c1',
        name: 'Ops',
        slug: 'ops',
        kind: 'webhook',
        config: { url: 'https://x' },
        enabled: true,
        minSeverity: 'warn',
      },
    ];
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = typeof url === 'string' ? url : url.toString();
      if (u.includes('/test')) {
        return { ok: true, json: async () => ({ ok: true, dispatched: 1 }) };
      }
      if (u.includes('/channels')) {
        return { ok: true, json: async () => ({ channels }) };
      }
      void init;
      return { ok: true, json: async () => ({ subscriptions: [] }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<AlertChannelManager />);
    });

    await waitFor(() => {
      expect(screen.getByText('Send test')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Send test'));
    });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            typeof url === 'string' &&
            url === '/api/fleet/alerts/test' &&
            (init as RequestInit | undefined)?.method === 'POST'
        )
      ).toBe(true);
    });
  });

  it('switches to subscriptions tab and lists them', async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      const u = typeof url === 'string' ? url : url.toString();
      if (u.includes('/subscriptions')) {
        return {
          ok: true,
          json: async () => ({
            subscriptions: [
              {
                _id: 's1',
                name: 'Reboots',
                channelId: 'c1',
                eventKinds: ['node.reboot'],
                minSeverity: 'warn',
                enabled: true,
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ channels: [] }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<AlertChannelManager />);
    });

    await waitFor(() => {
      expect(screen.getByText('Subscriptions')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Subscriptions'));
    });

    await waitFor(() => {
      expect(screen.getByText('Reboots')).toBeDefined();
    });
    expect(screen.getByText('node.reboot')).toBeDefined();

    const table = screen.getByRole('table', { name: 'Alert subscriptions' });
    expect(table.className).toContain('max-md:block');

    const headers = table.querySelectorAll('thead th');
    expect(headers).toHaveLength(5);
    headers.forEach((header) => {
      expect(header.getAttribute('scope')).toBe('col');
    });
    expect(table.querySelector('thead')?.className).toContain('max-md:sr-only');

    const row = table.querySelector('tbody tr');
    expect(row?.className).toContain('max-md:grid');
    expect(row?.querySelectorAll('td')[1]?.className).toContain('max-md:break-all');
    expect(row?.querySelectorAll('td')[2]?.className).toContain('max-md:break-words');
  });

  it('seeds slack and email channels when editing and handles non-Error rejections', async () => {
    const channels = [
      {
        _id: 'c-email',
        name: 'Ops Email',
        slug: 'ops-email',
        kind: 'email',
        config: { to: ['ops@example.com', 123, 'oncall@example.com'], subject: 'Fleet Alert' },
        enabled: true,
        minSeverity: 'error',
      },
      {
        _id: 'c-slack',
        name: 'Ops Slack',
        slug: 'ops-slack',
        kind: 'slack',
        config: { webhookUrl: 'https://hooks.slack.com/services/T/B/X', channel: '#ops' },
        enabled: true,
        minSeverity: 'warn',
      },
    ];
    const fetchMock = vi.fn(async (url: string | URL) => {
      const u = typeof url === 'string' ? url : url.toString();
      if (u.includes('/test')) {
        return {
          ok: false,
          status: 502,
          json: async () => ({ failures: [{ channelId: 'c-email', error: 'SMTP unreachable' }] }),
        };
      }
      if (u.includes('/channels')) {
        return { ok: true, json: async () => ({ channels }) };
      }
      return { ok: true, json: async () => ({ subscriptions: [] }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<AlertChannelManager />);
    });

    await waitFor(() => {
      expect(screen.getByText('Ops Email')).toBeDefined();
    });

    const editButtons = screen.getAllByText('Edit');
    await act(async () => {
      fireEvent.click(editButtons[0]);
    });

    expect((screen.getByLabelText('To (comma-separated)') as HTMLInputElement).value).toBe(
      'ops@example.com, oncall@example.com'
    );
    expect((screen.getByLabelText('Subject (optional)') as HTMLInputElement).value).toBe(
      'Fleet Alert'
    );

    await act(async () => {
      fireEvent.click(screen.getAllByText('Edit')[1]);
    });
    expect((screen.getByLabelText('Slack webhook URL') as HTMLInputElement).value).toBe(
      'https://hooks.slack.com/services/T/B/X'
    );
    expect((screen.getByLabelText('Channel override (optional)') as HTMLInputElement).value).toBe(
      '#ops'
    );

    await act(async () => {
      fireEvent.click(screen.getByLabelText('Send test to Ops Email'));
    });

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('SMTP unreachable');
    });
  });
});
