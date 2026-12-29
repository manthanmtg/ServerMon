import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import UsersPage from './UsersPage';
import { ToastProvider } from '@/components/ui/toast';

vi.mock('@/components/layout/ProShell', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="pro-shell">{children}</div>
  ),
}));

const mockOSUsers = [
  {
    username: 'root',
    uid: 0,
    home: '/root',
    shell: '/bin/bash',
    groups: ['root', 'sudo'],
    hasSudo: true,
    sshKeysCount: 2,
  },
  {
    username: 'user1',
    uid: 1001,
    home: '/home/user1',
    shell: '/bin/zsh',
    groups: ['user1'],
    hasSudo: false,
    sshKeysCount: 1,
  },
];

const mockWebUsers = [
  {
    id: 'web-1',
    username: 'admin',
    role: 'admin',
    isActive: true,
    lastLoginAt: new Date().toISOString(),
  },
  {
    id: 'web-2',
    username: 'operator',
    role: 'user',
    isActive: false,
    lastLoginAt: null,
  },
];

describe('UsersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('type=os')) {
        return Promise.resolve({ ok: true, json: async () => mockOSUsers });
      }
      if (url.includes('type=web')) {
        return Promise.resolve({ ok: true, json: async () => mockWebUsers });
      }
      return Promise.resolve({ ok: true, json: async () => ({ status: 'ok' }) });
    });

    // Mock window.confirm
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  const renderPage = async () => {
    let result: ReturnType<typeof render>;
    await act(async () => {
      result = render(
        <ToastProvider>
          <UsersPage />
        </ToastProvider>
      );
    });
    return result!;
  };

  const tableView = () => within(screen.getByRole('table'));

  it('renders loading state initially', async () => {
    let resolveOS: (value: Response) => void;
    vi.mocked(global.fetch).mockImplementation((url) => {
      const urlString = url.toString();
      if (urlString.includes('type=os')) {
        return new Promise<Response>((resolve) => {
          resolveOS = resolve;
        });
      }
      return Promise.resolve(Response.json([]));
    });

    await act(async () => {
      render(
        <ToastProvider>
          <UsersPage />
        </ToastProvider>
      );
    });

    expect(tableView().getByText(/Scanning identity records/i)).toBeDefined();

    await act(async () => {
      resolveOS!(Response.json(mockOSUsers));
    });

    await waitFor(() => expect(screen.queryByText(/Scanning identity records/i)).toBeNull());
  });

  it('renders OS users by default', async () => {
    await renderPage();
    await waitFor(() => tableView().getByText('root'));
    expect(tableView().getByText('user1')).toBeDefined();
    expect(tableView().getByText('/root')).toBeDefined();
    expect(tableView().getByText('/bin/bash')).toBeDefined();
  });

  it('switches to Web Access tab', async () => {
    await renderPage();
    const osTab = screen.getByRole('button', { name: 'OS Users' });
    const webTab = screen.getByRole('button', { name: 'Web Access' });
    expect(osTab).toHaveAttribute('aria-pressed', 'true');
    expect(webTab).toHaveAttribute('aria-pressed', 'false');

    await act(async () => {
      fireEvent.click(webTab);
    });

    await waitFor(() => expect(tableView().getByText('operator')).toBeDefined());
    expect(osTab).toHaveAttribute('aria-pressed', 'false');
    expect(webTab).toHaveAttribute('aria-pressed', 'true');
    expect(tableView().getByText('Active')).toBeDefined();
    expect(tableView().getByText('Disabled')).toBeDefined();
  });

  it('filters users by search', async () => {
    await renderPage();
    await waitFor(() => tableView().getByText('root'));

    const searchInput = screen.getByPlaceholderText('Search users...');
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'user1' } });
    });

    expect(tableView().getByText('user1')).toBeDefined();
    expect(tableView().queryByText('root')).toBeNull();
  });

  it('toggles sudo privilege for OS user', async () => {
    await renderPage();
    await waitFor(() => tableView().getByText('user1'));

    const row = tableView().getByText('root').closest('tr')!;
    const sudoButton = within(row).getByTestId('toggle-sudo-btn');

    await act(async () => {
      fireEvent.click(sudoButton);
    });

    expect(vi.mocked(global.fetch)).toHaveBeenCalledWith(
      '/api/modules/users',
      expect.objectContaining({
        method: 'PATCH',
      })
    );
  });

  it('updates role for web user', async () => {
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByText('Web Access'));
    });
    await waitFor(() => tableView().getByText('operator'));

    const row = tableView().getByText('operator').closest('tr')!;
    const roleButton = within(row).getByText('user');

    await act(async () => {
      fireEvent.click(roleButton);
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/users',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ type: 'web', id: 'web-2', role: 'admin' }),
      })
    );
  });

  it('deletes an OS user with confirmation', async () => {
    await renderPage();
    await waitFor(() => tableView().getByText('user1'));

    const row = tableView().getByText('user1').closest('tr')!;
    const deleteButton = within(row).getByTestId('delete-user-btn');

    await act(async () => {
      fireEvent.click(deleteButton);
    });

    expect(window.confirm).toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('username=user1'),
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('shows add user modal', async () => {
    await renderPage();
    const addButton = screen.getByText(/Add User/i);
    await act(async () => {
      fireEvent.click(addButton);
    });

    expect(screen.getByText('Add OS User')).toBeDefined();
  });

  it('handles fetch errors', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('API Failure'));
    await renderPage();
    await waitFor(() => expect(screen.queryByText(/Scanning identity records/i)).toBeNull());
    const alert = screen.getByRole('alert', { name: 'Users load error' });
    expect(alert).toHaveTextContent('Failed to load users');
    expect(alert).toHaveTextContent('API Failure');
  });

  it('retries transient 503 GET responses and recovers on Retry button click', async () => {
    let osAttempts = 0;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('type=os')) {
        osAttempts += 1;
        if (osAttempts <= 2) {
          return Promise.resolve({
            ok: false,
            status: 503,
            json: async () => ({ error: 'Service unavailable' }),
          });
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => mockOSUsers });
      }
      if (url.includes('type=web')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => mockWebUsers });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ status: 'ok' }) });
    });

    await renderPage();

    await waitFor(() => {
      expect(screen.getByRole('alert', { name: 'Users load error' })).toHaveTextContent(
        'Service unavailable'
      );
    });
    expect(osAttempts).toBe(2);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    });

    await waitFor(() => expect(tableView().getByText('root')).toBeDefined());
    expect(screen.queryByRole('alert', { name: 'Users load error' })).toBeNull();
  });

  it('surfaces an error when the API returns a malformed user payload', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('type=os')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ unexpected: true }),
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => mockWebUsers });
    });

    await renderPage();

    await waitFor(() => {
      expect(screen.getByRole('alert', { name: 'Users load error' })).toHaveTextContent(
        'Received invalid OS users payload'
      );
    });
  });

  it('aborts in-flight user requests on unmount', async () => {
    const signals: AbortSignal[] = [];
    global.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      if (init?.signal) signals.push(init.signal);
      return new Promise(() => {});
    });

    const { unmount } = await renderPage();

    await waitFor(() => {
      expect(signals).toHaveLength(2);
    });

    unmount();

    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it('surfaces an error toast when toggling sudo fails with a non-JSON 502 response', async () => {
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        return Promise.resolve({
          ok: false,
          status: 502,
          json: async () => {
            throw new SyntaxError('Unexpected token <');
          },
        });
      }
      if (url.includes('type=os')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => mockOSUsers });
      }
      if (url.includes('type=web')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => mockWebUsers });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });

    await renderPage();
    await waitFor(() => tableView().getByText('root'));

    const row = tableView().getByText('root').closest('tr')!;
    const sudoButton = within(row).getByTestId('toggle-sudo-btn');

    await act(async () => {
      fireEvent.click(sudoButton);
    });

    await waitFor(() => {
      expect(screen.getByText('Failed to update privileges (HTTP 502)')).toBeDefined();
    });
  });
});
