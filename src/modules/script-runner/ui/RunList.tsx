'use client';

import {
  Activity,
  ArrowDown,
  ArrowUpRight,
  Clock3,
  FileCode2,
  History,
  ListRestart,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isActiveRun, SCRIPT_RUNTIMES, type ScriptRun } from '../types';
import { workingDirectoryLabel } from './client';
import { RunBadge, RunElapsed } from './RunConsole';

export type RunListTab = 'active' | 'history';

interface RunListProps {
  active: ScriptRun[];
  history: ScriptRun[];
  historyCursor?: string;
  historyBusy: boolean;
  selectedId?: string;
  onSelect: (run: ScriptRun) => void;
  onMore: (cursor: string) => void;
  onRerun: (run: ScriptRun) => void;
  tab: RunListTab;
  onTab: (tab: RunListTab) => void;
  loading: boolean;
}

export default function RunList({
  active,
  history,
  historyCursor,
  historyBusy,
  selectedId,
  onSelect,
  onMore,
  onRerun,
  tab,
  onTab,
  loading,
}: RunListProps) {
  const runs = tab === 'active' ? active : history;
  return (
    <section className="sr-panel sr-runs" aria-label="Script runs">
      <header className="sr-panel-header sr-runs-header">
        <div>
          <Activity size={17} aria-hidden="true" />
          <h2>Runs</h2>
        </div>
        <div className="sr-segment" role="group" aria-label="Run view">
          <button type="button" aria-pressed={tab === 'active'} onClick={() => onTab('active')}>
            Active <span>{active.length}</span>
          </button>
          <button type="button" aria-pressed={tab === 'history'} onClick={() => onTab('history')}>
            <History size={14} aria-hidden="true" /> History
          </button>
        </div>
      </header>
      {runs.length ? (
        <div className="sr-run-list">
          {runs.map((run) => (
            <div className="sr-run-row" data-selected={run.id === selectedId} key={run.id}>
              <button
                type="button"
                className="sr-run-select"
                onClick={() => onSelect(run)}
                aria-pressed={run.id === selectedId}
              >
                <span className="sr-run-name">
                  <FileCode2 size={17} aria-hidden="true" />
                  <span>
                    <strong>{run.title}</strong>
                    <small title={workingDirectoryLabel(run)}>
                      {run.scheduledFor && 'Scheduled · '}
                      {SCRIPT_RUNTIMES[run.language ?? 'bash'].label} · {workingDirectoryLabel(run)}
                    </small>
                  </span>
                </span>
                <RunBadge run={run} />
                <span className="sr-row-time">
                  <Clock3 size={14} aria-hidden="true" />
                  <RunElapsed run={run} active={isActiveRun(run.status)} />
                </span>
                <span className="sr-row-date">
                  {tab === 'active'
                    ? run.requestedBy
                    : new Date(run.finishedAt ?? run.createdAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                </span>
                <ArrowUpRight className="sr-row-arrow" size={15} aria-hidden="true" />
              </button>
              {!isActiveRun(run.status) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title="Run again"
                  aria-label={`Run ${run.title} again`}
                  onClick={() => onRerun(run)}
                >
                  <ListRestart size={17} aria-hidden="true" />
                </Button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="sr-runs-empty" role={loading ? 'status' : undefined}>
          <Clock3 size={19} aria-hidden="true" />
          <span>
            {loading
              ? 'Loading runs…'
              : tab === 'active'
                ? 'No scripts running'
                : 'No completed runs yet'}
          </span>
        </div>
      )}
      {tab === 'history' && historyCursor && (
        <div className="sr-more">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            loading={historyBusy}
            onClick={() => onMore(historyCursor)}
          >
            <ArrowDown size={14} aria-hidden="true" /> Load older runs
          </Button>
        </div>
      )}
    </section>
  );
}
