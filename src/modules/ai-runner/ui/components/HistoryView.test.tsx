import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HistoryView } from './HistoryView';
import type { AIRunnerProfileDTO, AIRunnerRunDTO } from '../../types';

const profile: AIRunnerProfileDTO = {
  _id: 'profile-1',
  name: 'Codex',
  slug: 'codex',
  agentType: 'codex',
  invocationTemplate: 'codex "$PROMPT"',
  defaultTimeout: 30,
  maxTimeout: 120,
  shell: '/bin/bash',
  requiresTTY: false,
  env: {},
  enabled: true,
  locked: false,
  createdAt: '2026-04-21T00:00:00.000Z',
  updatedAt: '2026-04-21T00:00:00.000Z',
};

const run: AIRunnerRunDTO = {
  _id: 'run-1',
  agentProfileId: profile._id,
  promptContent: 'Review the deployment failure.',
  workingDirectory: '/srv/servermon',
  command: 'codex "$PROMPT"',
  status: 'failed',
  exitCode: 1,
  stdout: '',
  stderr: 'Failure details',
  rawOutput: 'Failure details',
  queuedAt: '2026-04-21T17:59:35.000Z',
  startedAt: '2026-04-21T18:00:00.000Z',
  triggeredBy: 'manual',
};

function renderHistory(openRunDetail = vi.fn()) {
  const rowRefs: Record<string, HTMLTableRowElement | null> = {};
  const setHistoryRowRef = (runId: string, node: HTMLTableRowElement | null) => {
    rowRefs[runId] = node;
  };

  render(
    <HistoryView
      runSearch=""
      setRunSearch={vi.fn()}
      historyStatusFilter="all"
      setHistoryStatusFilter={vi.fn()}
      historyTriggerFilter="all"
      setHistoryTriggerFilter={vi.fn()}
      historyProfileFilter="all"
      setHistoryProfileFilter={vi.fn()}
      historyScheduleFilter="all"
      setHistoryScheduleFilter={vi.fn()}
      profiles={[profile]}
      profileMap={{ [profile._id]: profile }}
      schedules={[]}
      filteredHistoryRuns={[run]}
      setHistoryRowRef={setHistoryRowRef}
      openRunDetail={openRunDetail}
      selectedRun={null}
      focusedHistoryRunId={null}
      loadAll={async () => {}}
      isActionPending={() => false}
      runExclusiveAction={async (_key, action) => action()}
      getRunDisplayName={() => 'Deployment review'}
      getRunContextLabel={() => 'Manual run'}
      promptMap={{}}
    />
  );

  return openRunDetail;
}

describe('HistoryView', () => {
  it('opens run details when Enter activates a history row', () => {
    const openRunDetail = renderHistory();
    const row = screen.getByText('Deployment review').closest('tr');

    expect(row).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(row!, { key: 'Enter' });

    expect(openRunDetail).toHaveBeenCalledWith(run);
  });

  it('opens run details without scrolling when Space activates a history row', () => {
    const openRunDetail = renderHistory();
    const row = screen.getByText('Deployment review').closest('tr');
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: ' ' });

    row!.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(openRunDetail).toHaveBeenCalledWith(run);
  });

  it('ticks running duration every second for active runs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-26T10:00:05Z'));

    const activeRun: AIRunnerRunDTO = {
      ...run,
      _id: 'run-live',
      promptContent: 'Running deployment',
      status: 'running',
      exitCode: undefined,
      durationSeconds: undefined,
      queuedAt: '2026-04-26T10:00:00Z',
      startedAt: '2026-04-26T10:00:00Z',
    };

    render(
      <HistoryView
        runSearch=""
        setRunSearch={vi.fn()}
        historyStatusFilter="all"
        setHistoryStatusFilter={vi.fn()}
        historyTriggerFilter="all"
        setHistoryTriggerFilter={vi.fn()}
        historyProfileFilter="all"
        setHistoryProfileFilter={vi.fn()}
        historyScheduleFilter="all"
        setHistoryScheduleFilter={vi.fn()}
        profiles={[]}
        profileMap={{}}
        schedules={[]}
        filteredHistoryRuns={[activeRun]}
        setHistoryRowRef={vi.fn()}
        openRunDetail={vi.fn()}
        selectedRun={null}
        focusedHistoryRunId={null}
        loadAll={vi.fn(async () => {})}
        isActionPending={() => false}
        runExclusiveAction={vi.fn(async () => {})}
        getRunDisplayName={() => 'Live run'}
        getRunContextLabel={() => 'Manual'}
        promptMap={{}}
      />
    );

    expect(screen.getByText('5s')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(screen.getByText('7s')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('updates live duration without re-rendering history rows on each tick', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-04-26T10:00:05Z'));

      const activeRun: AIRunnerRunDTO = {
        ...run,
        _id: 'run-live',
        promptContent: 'Running deployment',
        status: 'running',
        exitCode: undefined,
        durationSeconds: undefined,
        queuedAt: '2026-04-26T10:00:00Z',
        startedAt: '2026-04-26T10:00:00Z',
      };
      const completedRun: AIRunnerRunDTO = {
        ...run,
        _id: 'run-done',
        promptContent: 'Finished deployment',
        status: 'completed',
        exitCode: 0,
        durationSeconds: 42,
      };
      const rowRefs: Record<string, HTMLTableRowElement | null> = {};
      const setHistoryRowRef = (runId: string, node: HTMLTableRowElement | null) => {
        rowRefs[runId] = node;
      };
      const getRunDisplayName = vi.fn((item: AIRunnerRunDTO) =>
        item._id === 'run-live' ? 'Live run' : 'Completed run'
      );

      render(
        <HistoryView
          runSearch=""
          setRunSearch={vi.fn()}
          historyStatusFilter="all"
          setHistoryStatusFilter={vi.fn()}
          historyTriggerFilter="all"
          setHistoryTriggerFilter={vi.fn()}
          historyProfileFilter="all"
          setHistoryProfileFilter={vi.fn()}
          historyScheduleFilter="all"
          setHistoryScheduleFilter={vi.fn()}
          profiles={[]}
          profileMap={{}}
          schedules={[]}
          filteredHistoryRuns={[activeRun, completedRun]}
          setHistoryRowRef={setHistoryRowRef}
          openRunDetail={vi.fn()}
          selectedRun={null}
          focusedHistoryRunId={null}
          loadAll={vi.fn(async () => {})}
          isActionPending={() => false}
          runExclusiveAction={vi.fn(async () => {})}
          getRunDisplayName={getRunDisplayName}
          getRunContextLabel={() => 'Manual'}
          promptMap={{}}
        />
      );

      expect(rowRefs['run-live']).toBe(screen.getByText('Live run').closest('tr'));
      expect(rowRefs['run-done']).toBe(screen.getByText('Completed run').closest('tr'));
      expect(screen.getByText('5s')).toBeInTheDocument();

      getRunDisplayName.mockClear();

      act(() => {
        vi.advanceTimersByTime(2000);
      });

      expect(screen.getByText('7s')).toBeInTheDocument();
      expect(getRunDisplayName).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips re-rendering unaffected memoized rows when parent search or selection changes', () => {
    const secondRun: AIRunnerRunDTO = {
      ...run,
      _id: 'run-2',
      promptContent: 'Inspect disk health.',
      status: 'completed',
      exitCode: 0,
      durationSeconds: 18,
    };
    const rowRefs: Record<string, HTMLTableRowElement | null> = {};
    const setHistoryRowRef = vi.fn((runId: string, node: HTMLTableRowElement | null) => {
      rowRefs[runId] = node;
    });
    const profileMap = { [profile._id]: profile };
    const promptMap = {};
    const filteredHistoryRuns = [run, secondRun];
    const openRunDetail = vi.fn();
    const getRunDisplayName = vi.fn((item: AIRunnerRunDTO) =>
      item._id === 'run-1' ? 'Deployment review' : 'Disk check'
    );
    const getRunContextLabel = vi.fn(() => 'Manual run');
    const setRunSearch = vi.fn();
    const setHistoryStatusFilter = vi.fn();
    const setHistoryTriggerFilter = vi.fn();
    const setHistoryProfileFilter = vi.fn();
    const setHistoryScheduleFilter = vi.fn();
    const loadAll = vi.fn(async () => {});
    const isActionPending = vi.fn(() => false);
    const runExclusiveAction = vi.fn(async () => {});
    const profiles = [profile];
    const schedules: [] = [];

    const { rerender } = render(
      <HistoryView
        runSearch=""
        setRunSearch={setRunSearch}
        historyStatusFilter="all"
        setHistoryStatusFilter={setHistoryStatusFilter}
        historyTriggerFilter="all"
        setHistoryTriggerFilter={setHistoryTriggerFilter}
        historyProfileFilter="all"
        setHistoryProfileFilter={setHistoryProfileFilter}
        historyScheduleFilter="all"
        setHistoryScheduleFilter={setHistoryScheduleFilter}
        profiles={profiles}
        profileMap={profileMap}
        schedules={schedules}
        filteredHistoryRuns={filteredHistoryRuns}
        setHistoryRowRef={setHistoryRowRef}
        openRunDetail={openRunDetail}
        selectedRun={null}
        focusedHistoryRunId={null}
        loadAll={loadAll}
        isActionPending={isActionPending}
        runExclusiveAction={runExclusiveAction}
        getRunDisplayName={getRunDisplayName}
        getRunContextLabel={getRunContextLabel}
        promptMap={promptMap}
      />
    );

    expect(rowRefs['run-1']).toBe(screen.getByText('Deployment review').closest('tr'));
    expect(rowRefs['run-2']).toBe(screen.getByText('Disk check').closest('tr'));

    getRunDisplayName.mockClear();

    rerender(
      <HistoryView
        runSearch="deploy"
        setRunSearch={setRunSearch}
        historyStatusFilter="all"
        setHistoryStatusFilter={setHistoryStatusFilter}
        historyTriggerFilter="all"
        setHistoryTriggerFilter={setHistoryTriggerFilter}
        historyProfileFilter="all"
        setHistoryProfileFilter={setHistoryProfileFilter}
        historyScheduleFilter="all"
        setHistoryScheduleFilter={setHistoryScheduleFilter}
        profiles={profiles}
        profileMap={profileMap}
        schedules={schedules}
        filteredHistoryRuns={filteredHistoryRuns}
        setHistoryRowRef={setHistoryRowRef}
        openRunDetail={openRunDetail}
        selectedRun={run}
        focusedHistoryRunId={null}
        loadAll={loadAll}
        isActionPending={isActionPending}
        runExclusiveAction={runExclusiveAction}
        getRunDisplayName={getRunDisplayName}
        getRunContextLabel={getRunContextLabel}
        promptMap={promptMap}
      />
    );

    expect(getRunDisplayName).toHaveBeenCalledTimes(1);
    expect(getRunDisplayName).toHaveBeenCalledWith(run);
    expect(rowRefs['run-1']).toBe(screen.getByText('Deployment review').closest('tr'));
    expect(rowRefs['run-2']).toBe(screen.getByText('Disk check').closest('tr'));
  });
});
