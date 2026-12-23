'use client';

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AppsPage from './AppsPage';

const app = {
  id: 'app-1',
  name: 'Scheduled app',
  domain: 'app.example.com',
  sourceType: 'git',
  git: {
    url: 'https://example.com/app.git',
    branch: 'main',
    deployedSha: 'abc',
    autoUpdate: {
      enabled: true,
      intervalMinutes: 1440,
      nextRunAt: '2026-09-07T12:00:00Z',
      observedRemoteSha: 'abc',
      lastCheckCompletedAt: '2026-09-06T12:00:00Z',
      lastStatus: 'unchanged',
    },
  },
};
const health = {
  serverTime: '2026-09-06T12:00:00Z',
  worker: { status: 'healthy', lastSeenAt: '2026-09-06T12:00:00Z' },
  scheduler: { status: 'healthy', lastSuccessfulScanAt: '2026-09-06T12:00:00Z' },
};

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, '', '/apps');
});

describe('Apps automatic status refresh', () => {
  it('counts down from server time without polling and stops at the scheduled check', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-06T13:00:00Z'));
    const scheduled = {
      ...app,
      git: {
        ...app.git,
        autoUpdate: { ...app.git.autoUpdate, nextRunAt: '2026-09-06T12:00:03Z' },
      },
    };
    global.fetch = vi.fn(
      async () =>
        ({
          ok: true,
          json: async () => ({ apps: [scheduled], health }),
        }) as Response
    );

    await act(async () => {
      render(<AppsPage />);
    });
    expect(screen.getByText('Auto-update: Next update in 3s')).toBeTruthy();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText('Auto-update: Next update in 2s')).toBeTruthy();
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText('Auto-update: Due now')).toBeTruthy();
    expect(global.fetch).toHaveBeenCalledOnce();
  });

  it('shows detailed automatic status inside the app workspace', async () => {
    global.fetch = vi.fn(
      async () =>
        ({
          ok: true,
          json: async () => ({ apps: [app], health }),
        }) as Response
    );

    render(<AppsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Scheduled app workspace' }));

    expect(screen.getByRole('region', { name: 'Automatic updates' })).toBeTruthy();
    expect(screen.getByText('Up to date')).toBeTruthy();
  });

  it('marks the existing snapshot unavailable after a refresh fails', async () => {
    vi.useFakeTimers();
    let failed = false;
    global.fetch = vi.fn(
      async () =>
        ({
          ok: !failed,
          json: async () => (failed ? { error: 'Database unavailable' } : { apps: [app], health }),
        }) as Response
    );

    await act(async () => {
      render(<AppsPage />);
    });
    expect(screen.getByText('Automatic update scheduler is running')).toBeTruthy();
    expect(screen.getByText('Auto-update: Next update in 24h 00m 00s')).toBeTruthy();

    failed = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByText('Updates: status unavailable')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Scheduled app workspace' }));
    expect(screen.getByText('Status unavailable')).toBeTruthy();
    expect(screen.queryByText('Automatic update scheduler is running')).toBeNull();
  });
});
