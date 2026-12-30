import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScriptRun } from '../types';

const mockWorkingDirectoryLabel = vi.hoisted(() => vi.fn((run: ScriptRun) => run.cwd ?? 'Default'));

vi.mock('./client', async () => {
  const actual = await vi.importActual<typeof import('./client')>('./client');
  return {
    ...actual,
    workingDirectoryLabel: (run: ScriptRun) => mockWorkingDirectoryLabel(run),
  };
});

import RunList from './RunList';

const activeRun: ScriptRun = {
  id: 'run-active',
  title: 'Backup job',
  language: 'bash',
  status: 'running',
  cwd: '/srv/backups',
  args: [],
  timeoutSeconds: 60,
  requestedBy: 'admin',
  createdAt: '2026-12-26T11:00:00.000Z',
  startedAt: '2026-12-26T11:00:00.000Z',
  outputTruncated: false,
  exitCode: null,
  signal: null,
};

const finishedRun: ScriptRun = {
  ...activeRun,
  id: 'run-finished',
  title: 'Completed job',
  status: 'succeeded',
  exitCode: 0,
  finishedAt: '2026-12-26T11:00:12.000Z',
};

describe('RunList', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T11:00:05.000Z'));
    mockWorkingDirectoryLabel.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('ticks live elapsed time for active runs without re-rendering RunList', () => {
    render(
      <RunList
        active={[activeRun]}
        history={[]}
        historyBusy={false}
        onSelect={vi.fn()}
        onMore={vi.fn()}
        onRerun={vi.fn()}
        tab="active"
        onTab={vi.fn()}
        loading={false}
      />
    );

    expect(screen.getByText('5s')).toBeInTheDocument();

    mockWorkingDirectoryLabel.mockClear();

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(screen.getByText('8s')).toBeInTheDocument();
    expect(mockWorkingDirectoryLabel).not.toHaveBeenCalled();
  });

  it('does not tick elapsed time for finished runs on the history tab', () => {
    render(
      <RunList
        active={[activeRun]}
        history={[finishedRun]}
        historyBusy={false}
        onSelect={vi.fn()}
        onMore={vi.fn()}
        onRerun={vi.fn()}
        tab="history"
        onTab={vi.fn()}
        loading={false}
      />
    );

    expect(screen.getByText('12s')).toBeInTheDocument();
    mockWorkingDirectoryLabel.mockClear();

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.getByText('12s')).toBeInTheDocument();
    expect(mockWorkingDirectoryLabel).not.toHaveBeenCalled();
  });

  it('exposes accessible run view controls and hides decorative icons', () => {
    const { container } = render(
      <RunList
        active={[activeRun]}
        history={[finishedRun]}
        historyCursor="cursor-1"
        historyBusy={false}
        selectedId={finishedRun.id}
        onSelect={vi.fn()}
        onMore={vi.fn()}
        onRerun={vi.fn()}
        tab="history"
        onTab={vi.fn()}
        loading={false}
      />
    );

    const group = screen.getByRole('group', { name: 'Run view' });
    const activeButton = screen.getByRole('button', { name: /Active/ });
    const historyButton = screen.getByRole('button', { name: 'History' });
    expect(group).toContainElement(activeButton);
    expect(group).toContainElement(historyButton);
    expect(activeButton).toHaveAttribute('type', 'button');
    expect(historyButton).toHaveAttribute('type', 'button');
    expect(screen.getByRole('button', { name: /^Completed job/ })).toHaveAttribute(
      'type',
      'button'
    );
    expect(screen.getByRole('button', { name: 'Run Completed job again' })).toHaveAttribute(
      'type',
      'button'
    );
    expect(screen.getByRole('button', { name: 'Load older runs' })).toHaveAttribute(
      'type',
      'button'
    );

    const icons = container.querySelectorAll('svg');
    expect(icons.length).toBeGreaterThan(0);
    icons.forEach((icon) => {
      expect(icon).toHaveAttribute('aria-hidden', 'true');
    });
  });

  it('marks the loading empty state with a status role', () => {
    render(
      <RunList
        active={[]}
        history={[]}
        historyBusy={false}
        onSelect={vi.fn()}
        onMore={vi.fn()}
        onRerun={vi.fn()}
        tab="active"
        onTab={vi.fn()}
        loading
      />
    );

    expect(screen.getByRole('status')).toHaveTextContent('Loading runs…');
  });
});
