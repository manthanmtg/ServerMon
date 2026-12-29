import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstallJob } from '../../types';
import { InstallHistory } from './InstallHistory';

describe('InstallHistory', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reports a failed request and recovers on the next poll', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({ ok: true, json: async () => ({ jobs: [] }) })
    );

    await act(async () => {
      render(<InstallHistory onViewJob={vi.fn()} onRollback={vi.fn()} />);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to load installation history');
    expect(screen.queryByText('No installation history yet')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('No installation history yet')).toBeDefined();
  });

  it('renders labeled actions and falls back gracefully for invalid timestamps', async () => {
    const onViewJob = vi.fn();
    const onRollback = vi.fn();
    const jobs: InstallJob[] = [
      {
        id: 'job-1',
        templateId: 'uptime-kuma',
        templateName: 'Uptime Kuma',
        methodId: 'docker-compose',
        config: { domain: 'status.example.com' },
        status: 'success',
        steps: [
          { step: 'preflight', label: 'Pre-flight Checks', status: 'success', logs: [] },
          { step: 'install', label: 'Install Service', status: 'success', logs: [] },
        ],
        startedAt: 'not-a-date',
      },
      {
        id: 'job-2',
        templateId: 'grafana',
        templateName: 'Grafana',
        methodId: 'package-manager',
        config: {},
        status: 'running',
        steps: [],
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ jobs }) })
    );

    await act(async () => {
      render(<InstallHistory onViewJob={onViewJob} onRollback={onRollback} />);
    });

    expect(screen.getByText('not-a-date')).toBeDefined();
    expect(screen.getByText(/2\/2 steps/)).toBeDefined();
    expect(screen.getByText('Success')).toBeDefined();
    expect(screen.getByText('Running')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'View details for Uptime Kuma' }));
    expect(onViewJob).toHaveBeenCalledWith('job-1');

    fireEvent.click(screen.getByRole('button', { name: 'Rollback Uptime Kuma' }));
    expect(onRollback).toHaveBeenCalledWith('job-1');

    expect(screen.queryByRole('button', { name: 'Rollback Grafana' })).toBeNull();
  });
});
