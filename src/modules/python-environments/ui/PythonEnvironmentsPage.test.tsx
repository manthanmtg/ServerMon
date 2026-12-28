import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PythonEnvironmentsPage from './PythonEnvironmentsPage';
import type { PythonEnvironmentDetail, PythonEnvironmentOverview } from '../types';

const mockOverview: PythonEnvironmentOverview = {
  online: true,
  supported: true,
  interpreters: [{ id: 'uv-3.12.7', version: '3.12.7' }],
  interpreterInstalls: [],
  environments: [
    {
      id: 'env-1',
      name: 'Analytics',
      interpreterId: 'uv-3.12.7',
      active: {
        id: 'rev-12345678',
        stage: 'ready',
        createdAt: '2026-12-28T10:00:00.000Z',
        finishedAt: '2026-12-28T10:01:00.000Z',
        pythonVersion: '3.12.7',
        packageCount: 2,
      },
      latest: {
        id: 'rev-12345678',
        stage: 'ready',
        createdAt: '2026-12-28T10:00:00.000Z',
        finishedAt: '2026-12-28T10:01:00.000Z',
        pythonVersion: '3.12.7',
        packageCount: 2,
      },
      scriptsCount: 0,
      diskBytes: 4096,
    },
  ],
};

const mockDetail: PythonEnvironmentDetail = {
  ...mockOverview.environments[0],
  requirements: 'httpx==0.28.1',
  revisions: [
    {
      id: 'rev-12345678',
      stage: 'ready',
      createdAt: '2026-12-28T10:00:00.000Z',
      finishedAt: '2026-12-28T10:01:00.000Z',
      pythonVersion: '3.12.7',
      packageCount: 2,
      packages: [{ name: 'httpx', version: '0.28.1' }],
    },
  ],
  consumers: [],
};

describe('PythonEnvironmentsPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.clearAllMocks();
    if (typeof HTMLDialogElement !== 'undefined') {
      HTMLDialogElement.prototype.showModal = function showModal() {
        this.setAttribute('open', '');
      };
      HTMLDialogElement.prototype.close = function close() {
        this.removeAttribute('open');
      };
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('retries transient 503 overview responses and renders environments', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Temporarily unavailable' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockOverview,
      } as Response);
    global.fetch = fetchMock;

    render(<PythonEnvironmentsPage />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Analytics' })).toBeDefined();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('surfaces an error instead of crashing on malformed overview JSON', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ online: true }),
    } as Response);

    render(<PythonEnvironmentsPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Received an invalid Python Environments overview.'
      );
    });
  });

  it('shows error with Retry and Back actions when detail payload is malformed', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/modules/python-environments') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => mockOverview,
        } as Response);
      }
      if (url === '/api/modules/python-environments/env-1') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ id: 'env-1' }),
        } as Response);
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    render(<PythonEnvironmentsPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Analytics' })).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Analytics' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Received an invalid Python environment response.'
      );
      expect(screen.getByRole('button', { name: /Back to environments/i })).toBeDefined();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined();
    });
    expect(screen.queryByText('Loading environment…')).toBeNull();
  });

  it('does not retry non-idempotent POST requests on 503', async () => {
    let postCalls = 0;
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/modules/python-environments' && (!init?.method || init.method === 'GET')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => mockOverview,
        } as Response);
      }
      if (url === '/api/modules/python-environments' && init?.method === 'POST') {
        postCalls += 1;
        return Promise.resolve({
          ok: false,
          status: 503,
          json: async () => ({ error: 'Worker offline' }),
        } as Response);
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    render(<PythonEnvironmentsPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /New environment/i })).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: /New environment/i }));
    fireEvent.change(screen.getByPlaceholderText('Weather Telegram Bot'), {
      target: { value: 'Bot' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create environment' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Worker offline');
    });
    expect(postCalls).toBe(1);
  });

  it('surfaces an explicit error when create response omits id', async () => {
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/modules/python-environments' && (!init?.method || init.method === 'GET')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => mockOverview,
        } as Response);
      }
      if (url === '/api/modules/python-environments' && init?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 202,
          json: async () => ({ ok: true }),
        } as Response);
      }
      if (url === '/api/modules/python-environments/env-1') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => mockDetail,
        } as Response);
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    render(<PythonEnvironmentsPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /New environment/i })).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: /New environment/i }));
    fireEvent.change(screen.getByPlaceholderText('Weather Telegram Bot'), {
      target: { value: 'Bot' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create environment' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Received an invalid response when creating the environment.'
      );
    });
  });

  it('surfaces timeout errors from resilientFetch', async () => {
    global.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    render(<PythonEnvironmentsPage />);

    // First attempt times out at 10s, retry delay is 500ms, retry times out at 10s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(21_000);
    });

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Request timed out after 10000ms');
    });
  });
});
