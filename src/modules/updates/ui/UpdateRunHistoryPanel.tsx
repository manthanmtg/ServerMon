'use client';

import { ChevronRight, History } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { UpdateRunStatus } from '@/types/updates';

export function formatElapsed(startedAt: string, finishedAt?: string) {
  const start = new Date(startedAt).getTime();
  const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const secs = Math.floor((end - start) / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  return `${mins}m ${remSecs}s`;
}

const runLabels = {
  packages: 'System packages',
  servermon: 'ServerMon app',
  agent: 'ServerMon agent',
  combined: 'App and agent',
  unknown: 'Update',
};

interface UpdateRunHistoryPanelProps {
  runHistory: UpdateRunStatus[];
  message: string | null;
  onViewRun: (runId: string) => void;
  expanded: boolean;
  onToggle: () => void;
}

export function UpdateRunHistoryPanel({
  runHistory,
  message,
  onViewRun,
  expanded,
  onToggle,
}: UpdateRunHistoryPanelProps) {
  const runs = expanded ? runHistory : runHistory.slice(0, 5);
  return (
    <section className="rounded-xl border border-border bg-card text-card-foreground">
      <div className="flex items-center justify-between gap-2 px-4 py-2">
        <h2 className="font-semibold">{expanded ? 'Update history' : 'Recent runs'}</h2>
        <button
          type="button"
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline"
          aria-expanded={expanded}
          aria-controls="update-run-history"
          onClick={onToggle}
        >
          <History className="size-4" />
          {expanded ? 'Show recent' : 'History'}
        </button>
      </div>
      <div
        id="update-run-history"
        data-testid="update-run-history"
        className={cn(
          'divide-y divide-border border-t border-border',
          expanded && 'max-h-[32rem] overflow-auto'
        )}
      >
        {message && (
          <p role="status" className="p-4 text-sm text-muted-foreground">
            {message}
          </p>
        )}
        {!runs.length && !message && (
          <p className="p-4 text-sm text-muted-foreground">No update runs recorded yet</p>
        )}
        {runs.map((run) => (
          <button
            type="button"
            key={run.runId}
            onClick={() => onViewRun(run.runId)}
            className="grid min-h-11 w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-left text-sm hover:bg-muted/50 focus-visible:outline-primary focus-visible:-outline-offset-2 @min-[44rem]:grid-cols-[1.2fr_1fr_1fr_5rem_auto]"
          >
            <span className="font-medium">
              {runLabels[run.type ?? 'unknown']}
              <span className="block text-xs font-normal capitalize text-muted-foreground">
                {run.trigger}
                {expanded && run.pid > 0 && ` · PID ${run.pid}`}
              </span>
            </span>
            <time
              dateTime={run.startedAt}
              className="text-xs text-muted-foreground @max-[44rem]:row-start-2"
            >
              {new Date(run.startedAt).toLocaleString([], {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </time>
            <span className="flex items-center gap-2 text-xs capitalize @max-[44rem]:justify-self-end">
              <span
                className={cn(
                  'size-2 rounded-full',
                  run.status === 'completed'
                    ? 'bg-success'
                    : run.status === 'failed'
                      ? 'bg-destructive'
                      : run.status === 'running'
                        ? 'bg-primary'
                        : 'bg-muted-foreground'
                )}
              />
              {run.status}
            </span>
            <span className="text-right text-xs tabular-nums text-muted-foreground">
              {run.finishedAt
                ? formatElapsed(run.startedAt, run.finishedAt)
                : run.status === 'running'
                  ? 'In progress'
                  : '—'}
            </span>
            <ChevronRight className="size-4 text-muted-foreground @max-[44rem]:hidden" />
            <span className="sr-only">View logs</span>
          </button>
        ))}
      </div>
    </section>
  );
}
