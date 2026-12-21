import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { startAuthentication } from '@simplewebauthn/browser';
import LoginPage from './page';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('@simplewebauthn/browser', () => ({
  startAuthentication: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('@/lib/BrandContext', () => ({
  useBrand: () => ({
    settings: { pageTitle: 'ServerMon', logoBase64: '' },
  }),
}));

describe('LoginPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('renders the login form with username and password fields', () => {
    render(<LoginPage />);
    expect(screen.getByPlaceholderText('admin')).toBeDefined();
    expect(screen.getByPlaceholderText('Enter your password')).toBeDefined();
  });

  it('renders the page title from brand settings', () => {
    render(<LoginPage />);
    expect(screen.getByText('ServerMon')).toBeDefined();
  });

  it('renders the Continue button', () => {
    render(<LoginPage />);
    expect(screen.getByText('Continue')).toBeDefined();
  });

  it('renders the Sign in with Passkey button', () => {
    render(<LoginPage />);
    expect(screen.getByText('Sign in with Passkey')).toBeDefined();
  });

  it.each([
    [5, 'night', 'day'],
    [17, 'day', 'night'],
  ] as const)(
    'changes the scene at the local boundary after %i:59 without clearing input',
    (hour, before, after) => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date(2026, 11, 21, hour, 59, 59));
        const { container, unmount } = render(<LoginPage />);
        const scene = container.querySelector('[data-login-scene]');
        expect(scene).toHaveAttribute('data-login-scene', before);
        const username = screen.getByLabelText('Username');
        fireEvent.change(username, { target: { value: 'operator' } });
        act(() => {
          vi.advanceTimersByTime(1000);
        });
        expect(scene).toHaveAttribute('data-login-scene', after);
        expect(username).toHaveValue('operator');
        unmount();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('reveals and masks the password without submitting credentials', () => {
    render(<LoginPage />);
    const password = screen.getByLabelText('Password');
    fireEvent.change(password, { target: { value: 'demo' } });
    expect(password).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveValue('demo');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('verifies a passkey without submitting the password form', async () => {
    const options = { challenge: 'challenge' };
    vi.mocked(global.fetch)
      .mockResolvedValueOnce(Response.json(options))
      .mockResolvedValueOnce(Response.json({}));
    render(<LoginPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Passkey' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
    expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: options });
    expect(vi.mocked(global.fetch).mock.calls.map(([url]) => url)).toEqual([
      '/api/auth/passkey/login/options',
      '/api/auth/passkey/login/verify',
    ]);
  });

  it('shows error when credentials are invalid', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Invalid credentials' }),
    });

    render(<LoginPage />);

    fireEvent.change(screen.getByPlaceholderText('admin'), {
      target: { value: 'admin' },
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'wrongpass' },
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Continue'));
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid credentials');
    });
  });

  it('moves to step 2 (TOTP) after valid credentials', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });

    render(<LoginPage />);

    fireEvent.change(screen.getByPlaceholderText('admin'), {
      target: { value: 'admin' },
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'correctpass' },
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Continue'));
    });

    await waitFor(() => {
      expect(screen.getByText('Two-factor authentication')).toBeDefined();
    });
  });

  it('renders TOTP form in step 2', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });

    render(<LoginPage />);

    fireEvent.change(screen.getByPlaceholderText('admin'), {
      target: { value: 'admin' },
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'pass' },
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Continue'));
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText('000000')).toBeDefined();
      expect(screen.getByText('Verify')).toBeDefined();
    });
  });

  it('can go back from step 2 to step 1', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });

    render(<LoginPage />);

    fireEvent.change(screen.getByPlaceholderText('admin'), {
      target: { value: 'admin' },
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'pass' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    await act(async () => {
      fireEvent.click(screen.getByText('Continue'));
    });

    await waitFor(() => {
      expect(screen.getByText('Back to login')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Back to login'));
    });

    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText('Username')).toHaveValue('admin');
  });

  it('redirects to dashboard after successful TOTP', async () => {
    (global.fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) // verify credentials
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) }); // login with TOTP

    render(<LoginPage />);

    fireEvent.change(screen.getByPlaceholderText('admin'), {
      target: { value: 'admin' },
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'pass' },
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Continue'));
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText('000000')).toBeDefined();
    });

    fireEvent.change(screen.getByPlaceholderText('000000'), {
      target: { value: '123456' },
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Verify'));
    });

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/dashboard');
    });
  });

  it('shows TOTP error when verification fails', async () => {
    (global.fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) // verify credentials
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Invalid TOTP code' }) }); // login with TOTP

    render(<LoginPage />);

    fireEvent.change(screen.getByPlaceholderText('admin'), {
      target: { value: 'admin' },
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'pass' },
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Continue'));
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText('000000')).toBeDefined();
    });

    fireEvent.change(screen.getByPlaceholderText('000000'), {
      target: { value: '999999' },
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Verify'));
    });

    await waitFor(() => {
      expect(screen.getByText('Invalid TOTP code')).toBeDefined();
    });
  });

  it('renders security footer text', () => {
    render(<LoginPage />);
    expect(screen.getByText('Secured with Argon2 & TOTP')).toBeDefined();
  });

  it('renders logo when logoBase64 is empty', () => {
    render(<LoginPage />);
    // Should render the Activity icon (no img tag)
    expect(screen.queryByAltText('Logo')).toBeNull();
  });

  it('redirects to a safe next destination after login', async () => {
    window.history.replaceState({}, '', '/login?next=%2Fcli%2Fdevice%3Fcode%3DABC-234');
    (global.fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });

    render(<LoginPage />);
    fireEvent.change(screen.getByPlaceholderText('admin'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'pass' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Continue'));
    });
    await waitFor(() => {
      expect(screen.getByPlaceholderText('000000')).toBeDefined();
    });
    fireEvent.change(screen.getByPlaceholderText('000000'), { target: { value: '123456' } });
    await act(async () => {
      fireEvent.click(screen.getByText('Verify'));
    });
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/cli/device?code=ABC-234');
    });
    window.history.replaceState({}, '', '/login');
  });

  it('ignores unsafe protocol-relative next URLs on login', async () => {
    window.history.replaceState({}, '', '/login?next=//evil.example/steal');
    (global.fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });

    render(<LoginPage />);
    fireEvent.change(screen.getByPlaceholderText('admin'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'pass' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Continue'));
    });
    await waitFor(() => {
      expect(screen.getByPlaceholderText('000000')).toBeDefined();
    });
    fireEvent.change(screen.getByPlaceholderText('000000'), { target: { value: '123456' } });
    await act(async () => {
      fireEvent.click(screen.getByText('Verify'));
    });
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/dashboard');
    });
    window.history.replaceState({}, '', '/login');
  });
});
