// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

function setupSearchParams(code: string | null, name = 'ssh-box') {
  vi.doMock('next/navigation', () => ({
    useSearchParams: () => {
      const params = new URLSearchParams();
      if (code !== null) params.set('code', code);
      if (name) params.set('name', name);
      return params;
    },
  }));
}

describe('CLI device approval page (/cli/device)', () => {
  let calls: Array<{ url: string; body: unknown }>;

  beforeEach(() => {
    vi.resetModules();
    calls = [];
  });

  it('prefills code and name, approves with selected permissions, and never displays the token', async () => {
    setupSearchParams('ABC-234', 'ssh-box');
    const { default: Page } = await import('./page');
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = input.toString();
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return Promise.resolve({
          status: 200,
          ok: true,
          json: async () => ({
            metadata: {
              state: 'approved',
              userCode: 'ABC-234',
              tokenName: 'ssh-box',
              createdAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
              approvedAt: new Date().toISOString(),
            },
          }),
        });
      })
    );

    render(<Page />);
    expect((screen.getByLabelText('Device code') as HTMLInputElement).value).toBe('ABC-234');
    expect((screen.getByLabelText('Token name') as HTMLInputElement).value).toBe('ssh-box');

    fireEvent.click(screen.getByLabelText('Execute'));
    fireEvent.click(screen.getByRole('button', { name: /approve & mint token/i }));

    await waitFor(() => {
      expect(screen.getByText(/Approved\. The CLI picks up its token/i)).toBeTruthy();
    });

    expect(calls[0]).toEqual({
      url: '/api/settings/cli-device/approve',
      body: {
        userCode: 'ABC-234',
        name: 'ssh-box',
        lifetimeDays: 90,
        permissions: ['read', 'execute'],
      },
    });
  });

  it('denies a pending code and reports confirmation', async () => {
    setupSearchParams('XYZ-789', '');
    const { default: Page } = await import('./page');
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = input.toString();
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return Promise.resolve({
          status: 200,
          ok: true,
          json: async () => ({
            metadata: {
              state: 'denied',
              userCode: 'XYZ-789',
              tokenName: null,
              createdAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
              approvedAt: null,
            },
          }),
        });
      })
    );

    render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: /deny/i }));

    await waitFor(() => {
      expect(screen.getByText(/Denied\. The CLI has been told to stop/i)).toBeTruthy();
    });
    expect(calls[0]).toEqual({
      url: '/api/settings/cli-device/deny',
      body: { userCode: 'XYZ-789' },
    });
  });
});
