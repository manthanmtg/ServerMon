import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import UsersWidget from './UsersWidget';

const mockOSUsers = [{ username: 'root' }, { username: 'user1' }];

const mockWebUsers = [
  { username: 'admin', role: 'admin' },
  { username: 'operator', role: 'user' },
  { username: 'admin2', role: 'admin' },
];

describe('UsersWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('type=os')) {
        return Promise.resolve({
          ok: true,
          json: async () => mockOSUsers,
        });
      }
      if (url.includes('type=web')) {
        return Promise.resolve({
          ok: true,
          json: async () => mockWebUsers,
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fetches and displays user statistics components', async () => {
    await act(async () => {
      render(<UsersWidget />);
    });

    await waitFor(() => {
      expect(screen.getByText('Users & Access')).toBeDefined();
    });

    // Check counts
    // webCount: 3
    // osCount: 2
    // admins: 2
    expect(screen.getByText('3')).toBeDefined(); // Web Users

    // Use getAllByText for '2' since both OS users and Admins have count 2
    const twos = screen.getAllByText('2');
    expect(twos.length).toBeGreaterThanOrEqual(2);

    expect(screen.getByText('Active Admins')).toBeDefined();

    // The admin count uses the semantic success token with tabular numerals
    const adminCount = screen.getByText('2', { selector: '.text-success.tabular-nums' });
    expect(adminCount).toBeDefined();
  });

  it('announces that user statistics are loading', async () => {
    global.fetch = vi.fn((): Promise<Response> => new Promise(() => {}));

    render(<UsersWidget />);

    expect(screen.getByRole('status', { name: 'Loading user statistics' })).toBeDefined();
    expect(screen.getByText('Loading user data')).toBeDefined();
    expect(screen.queryByText('User data loaded')).not.toBeInTheDocument();
  });

  it('aborts user-statistics requests when the widget unmounts', async () => {
    const signals: AbortSignal[] = [];
    global.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      if (init?.signal) signals.push(init.signal);
      return new Promise(() => {});
    });

    const { unmount } = render(<UsersWidget />);

    await waitFor(() => {
      expect(signals).toHaveLength(2);
    });

    unmount();

    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it('makes unavailable user statistics explicit instead of reporting access as secure', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

    await act(async () => {
      render(<UsersWidget />);
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('User statistics unavailable');
    });

    expect(screen.queryByText('Access Secure')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Users & Permissions' })).toHaveAttribute(
      'href',
      '/users'
    );
  });

  it('treats unsuccessful user API responses as unavailable data', async () => {
    global.fetch = vi.fn().mockImplementation(() => Promise.resolve({ ok: false }));

    await act(async () => {
      render(<UsersWidget />);
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('User statistics unavailable');
    });
    expect(screen.queryByText('Access Secure')).not.toBeInTheDocument();
  });

  it('treats malformed user payloads as unavailable data', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('type=os')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ users: mockOSUsers }),
        });
      }
      if (url.includes('type=web')) {
        return Promise.resolve({
          ok: true,
          json: async () => [{ username: 'admin', role: 'admin' }],
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    await act(async () => {
      render(<UsersWidget />);
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('User statistics unavailable');
    });
    expect(screen.queryByText('User data loaded')).not.toBeInTheDocument();
  });

  it('retries transient 503 responses and recovers with user counts', async () => {
    let osAttempts = 0;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('type=os')) {
        osAttempts += 1;
        if (osAttempts === 1) {
          return Promise.resolve({ ok: false, status: 503, json: async () => ({}) });
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => mockOSUsers });
      }
      if (url.includes('type=web')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => mockWebUsers });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });

    await act(async () => {
      render(<UsersWidget />);
    });

    await waitFor(() => {
      expect(screen.getByText('User data loaded')).toBeInTheDocument();
    });
    expect(osAttempts).toBe(2);
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('treats invalid JSON responses as unavailable data', async () => {
    global.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      })
    );

    await act(async () => {
      render(<UsersWidget />);
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('User statistics unavailable');
    });
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('retries in place when the Retry button is clicked', async () => {
    let shouldFail = true;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (shouldFail) {
        return Promise.reject(new Error('Network error'));
      }
      if (url.includes('type=os')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => mockOSUsers });
      }
      if (url.includes('type=web')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => mockWebUsers });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });

    await act(async () => {
      render(<UsersWidget />);
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('User statistics unavailable');
    });

    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.getByText('User data loaded')).toBeInTheDocument();
    });
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('shows a timeout message when user statistics requests hang past the timeout', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true }
        );
      });
    });

    render(<UsersWidget />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(17_000);
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Loading user counts timed out.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
