import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
});
