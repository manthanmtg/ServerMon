import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EnvVarsWidget from './EnvVarsWidget';

const validSnapshot = {
  platform: 'linux',
  persistent: [{ key: 'OPENAI_API_KEY', sensitive: true }],
  session: [{ key: 'PATH' }, { key: 'HOME' }],
  skipped: [],
  target: { userFile: '/home/app/.profile' },
};

describe('EnvVarsWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => validSnapshot,
    } as Response);
  });

  it('announces loading state while fetching', () => {
    global.fetch = vi.fn().mockImplementation(() => new Promise<Response>(() => {}));

    render(<EnvVarsWidget />);

    expect(screen.getByRole('status', { name: 'Loading environment variables' })).toBeTruthy();
  });

  it('renders environment variable counts', async () => {
    render(<EnvVarsWidget />);

    await waitFor(() => expect(screen.getByText('EnvVars')).toBeTruthy());
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(screen.getByText('Env command')).toBeTruthy();
    expect(screen.getByText('/home/app/.profile')).toBeTruthy();
  });

  it('explains that the summary is unavailable when the env vars request times out and retries', async () => {
    let requestSignal: AbortSignal | undefined;
    const realSetTimeout = globalThis.setTimeout.bind(globalThis);
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation((handler, timeout) => {
      if ((timeout === 8000 || timeout === 250) && typeof handler === 'function') {
        return realSetTimeout(handler, 0);
      }

      return realSetTimeout(handler, timeout);
    });

    global.fetch = vi.fn().mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;

      return new Promise<Response>((_resolve, reject) => {
        requestSignal?.addEventListener('abort', () => {
          reject(new DOMException('Request aborted', 'AbortError'));
        });
      });
    });

    try {
      render(<EnvVarsWidget />);

      await waitFor(() => expect(requestSignal).toBeDefined());
      await waitFor(() => expect(requestSignal?.aborted).toBe(true));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Environment variable summary is unavailable.'
      );
      expect(
        screen.getByText('Loading environment variables timed out. Retry to try again.')
      ).toBeTruthy();
      expect(screen.queryByText('unknown')).toBeNull();

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => validSnapshot,
      } as Response);

      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

      await waitFor(() => expect(screen.getByText('/home/app/.profile')).toBeTruthy());
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it('shows unavailable alert instead of crashing on malformed payloads', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ unexpected: true }),
    } as Response);

    render(<EnvVarsWidget />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Environment variable summary is unavailable.'
    );
    expect(
      screen.getByText('Retry to try loading the environment variable summary again.')
    ).toBeTruthy();
  });

  it('aborts the in-flight request on unmount', async () => {
    let requestSignal: AbortSignal | undefined;
    global.fetch = vi.fn().mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });

    const { unmount } = render(<EnvVarsWidget />);

    await waitFor(() => expect(requestSignal).toBeDefined());
    expect(requestSignal?.aborted).toBe(false);

    unmount();

    expect(requestSignal?.aborted).toBe(true);
  });
});
