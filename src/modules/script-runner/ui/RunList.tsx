'use client';

import { useEffect, useState } from 'react';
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
import { elapsed, RunBadge } from './RunConsole';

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
  const [now, setNow] = useState(() => Date.now());
  const ticking = tab === 'active' && active.length > 0;
  useEffect(() => {
    if (!ticking) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [ticking]);

  const runs = tab === 'active' ? active : history;
  return (
    <section className="sr-panel sr-runs" aria-label="Script runs">
      <header className="sr-panel-header sr-runs-header">
        <div>
          <Activity size={17} />
          <h2>Runs</h2>
        </div>
        <div className="sr-segment" aria-label="Run view">
          <button aria-pressed={tab === 'active'} onClick={() => onTab('active')}>
            Active <span>{active.length}</span>
          </button>
          <button aria-pressed={tab === 'history'} onClick={() => onTab('history')}>
            <History size={14} /> History
          </button>
        </div>
      </header>
      {runs.length ? (
        <div className="sr-run-list">
          {runs.map((run) => (
            <div className="sr-run-row" data-selected={run.id === selectedId} key={run.id}>
              <button
                className="sr-run-select"
                onClick={() => onSelect(run)}
                aria-pressed={run.id === selectedId}
              >
                <span className="sr-run-name">
                  <FileCode2 size={17} />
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
                  <Clock3 size={14} />
                  {elapsed(run, now)}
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
                <ArrowUpRight className="sr-row-arrow" size={15} />
              </button>
              {!isActiveRun(run.status) && (
                <Button
                  variant="ghost"
                  size="icon"
                  title="Run again"
                  aria-label={`Run ${run.title} again`}
                  onClick={() => onRerun(run)}
                >
                  <ListRestart size={17} />
                </Button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="sr-runs-empty">
          <Clock3 size={19} />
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
            variant="ghost"
            size="sm"
            loading={historyBusy}
            onClick={() => onMore(historyCursor)}
          >
            <ArrowDown size={14} /> Load older runs
          </Button>
        </div>
      )}
    </section>
  );
}
