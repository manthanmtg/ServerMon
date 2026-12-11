// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const LOOPBACK = 'http://127.0.0.1:49152/one-time-secret';
const REMOTE = 'http://evil.example/steal';
const TOKEN = 'servermon_pat_' + 'a'.repeat(43);

function setupSearchParam(callback: string | null, name = 'prod-laptop') {
  vi.doMock('next/navigation', () => ({
    useSearchParams: () => {
      const params = new URLSearchParams();
      if (callback !== null) params.set('callback', callback);
      if (name) params.set('name', name);
      return params;
    },
  }));
}

describe('CLI browser approval page (/cli/link)', () => {
  let calls: Array<{ url: string; method?: string; body?: unknown }>;

  beforeEach(() => {
    vi.resetModules();
    calls = [];
  });

  it('refuses non-loopback callbacks without creating anything', async () => {
    setupSearchParam(REMOTE);
    const { default: Page } = await import('./page');
    render(<Page />);

    expect(await screen.findByText('Refused')).toBeTruthy();
    expect(screen.getByText(/loopback interface/i)).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it('refuses https callbacks and missing callbacks', async () => {
    setupSearchParam('https://127.0.0.1:49152/secret');
    const { default: HttpsPage } = await import('./page');
    render(<HttpsPage />);
    expect(await screen.findByText('Refused')).toBeTruthy();

    vi.resetModules();
    setupSearchParam(null);
    const { default: MissingPage } = await import('./page');
    render(<MissingPage />);
    expect(await screen.findByText(/Missing callback parameter/i)).toBeTruthy();
  });

  it('mints the token via settings API and delivers it to loopback without displaying it', async () => {
    setupSearchParam(LOOPBACK);
    const { default: Page } = await import('./page');
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = input.toString();
        let parsedBody: unknown = undefined;
        if (init?.body) {
          try {
            parsedBody = JSON.parse(String(init.body));
          } catch {
            parsedBody = String(init.body);
          }
        }
        calls.push({ url, method: init?.method ?? 'GET', body: parsedBody });
        if (url === '/api/settings/cli-tokens') {
          return Promise.resolve({
            status: 201,
            ok: true,
            json: async () => ({ token: TOKEN, metadata: { name: 'prod-laptop' } }),
          });
        }
        return Promise.resolve({ status: 200, ok: true, text: async () => '' });
      })
    );

    render(<Page />);
    const input = await screen.findByLabelText('Token name');
    expect((input as HTMLInputElement).value).toBe('prod-laptop');
    fireEvent.click(screen.getByLabelText('Write'));
    fireEvent.click(screen.getByRole('button', { name: /approve & deliver token/i }));

    await waitFor(() => {
      expect(screen.getByText(/Token delivered to the CLI and verified/i)).toBeTruthy();
    });

    const create = calls.find((c) => c.url === '/api/settings/cli-tokens');
    expect(create?.body).toEqual({
      name: 'prod-laptop',
      lifetimeDays: 90,
      permissions: ['read', 'write'],
    });

    const delivery = calls.find((c) => c.url === LOOPBACK);
    expect(delivery?.body).toBe(`token=${encodeURIComponent(TOKEN)}`);
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it('surfaces delivery errors and server conflicts without revealing the token', async () => {
    setupSearchParam(LOOPBACK);
    const { default: Page } = await import('./page');
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === '/api/settings/cli-tokens') {
          return Promise.resolve({
            status: 201,
            ok: true,
            json: async () => ({ token: TOKEN }),
          });
        }
        return Promise.resolve({ status: 404, ok: false, text: async () => '' });
      })
    );

    render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: /approve & deliver token/i }));

    await waitFor(() => {
      expect(screen.getByText(/did not accept the token/i)).toBeTruthy();
    });
    expect(document.body.textContent).not.toContain(TOKEN);
  });
});
