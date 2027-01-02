'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronsDown, MoreHorizontal, RefreshCcw } from 'lucide-react';
import { useTailViewport } from '@/components/operations/useTailViewport';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { AIRunnerLogEntry } from '../../types';
import { formatDateTime } from '../utils';

interface LogStreamViewProps {
  logEntries: AIRunnerLogEntry[];
  logStreamConnected: boolean;
  logSessionId: string;
  logLevelFilter: 'all' | AIRunnerLogEntry['level'];
  onLogLevelFilterChange: (value: 'all' | AIRunnerLogEntry['level']) => void;
  logFilePath: string;
  onRefreshTail: () => Promise<void>;
  isRefreshing: boolean;
  logsError: string | null;
  sessionRestarted: boolean;
}

const levelVariant = {
  error: 'destructive',
  warn: 'warning',
  info: 'outline',
  debug: 'secondary',
} as const;

export function LogStreamView({
  logEntries,
  logStreamConnected,
  logSessionId,
  logLevelFilter,
  onLogLevelFilterChange,
  logFilePath,
  onRefreshTail,
  isRefreshing,
  logsError,
  sessionRestarted,
}: LogStreamViewProps) {
  const entries = useMemo(
    () =>
      logLevelFilter === 'all'
        ? logEntries
        : logEntries.filter(({ level }) => level === logLevelFilter),
    [logEntries, logLevelFilter]
  );
  const formattedData = useMemo(
    () => entries.map((entry) => (entry.data ? JSON.stringify(entry.data, null, 2) : null)),
    [entries]
  );
  const tail = useTailViewport(entries);
  const { viewportRef, following } = tail;
  const anchor = useRef<{ id: string; offset: number } | null>(null);
  const [expiredAnchor, setExpiredAnchor] = useState<string | null>(null);

  function rememberAnchor() {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const top = viewport.getBoundingClientRect().top;
    const row = Array.from(viewport.querySelectorAll<HTMLElement>('[data-log-id]')).find(
      (element) => element.getBoundingClientRect().bottom > top
    );
    if (row?.dataset.logId)
      anchor.current = { id: row.dataset.logId, offset: row.getBoundingClientRect().top - top };
  }

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const saved = anchor.current;
    if (following || !viewport || !saved) return;
    const first = viewport.querySelector<HTMLElement>('[data-log-id]');
    const row = Array.from(viewport.querySelectorAll<HTMLElement>('[data-log-id]')).find(
      (element) => element.dataset.logId === saved.id
    );
    if (row) {
      viewport.scrollTop +=
        row.getBoundingClientRect().top - viewport.getBoundingClientRect().top - saved.offset;
    } else if (first && first.dataset.logId && entries.length) {
      viewport.scrollTop = 0;
      anchor.current = { id: first.dataset.logId, offset: 0 };
      const frame = requestAnimationFrame(() => setExpiredAnchor(saved.id));
      return () => cancelAnimationFrame(frame);
    }
  }, [entries, following, viewportRef]);

  function jump() {
    anchor.current = null;
    setExpiredAnchor(null);
    tail.jumpToLatest();
  }

  return (
    <section
      className="min-w-0 overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm"
      aria-label="Runner log feed"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border/70 px-3 py-2">
        <select
          aria-label="Log level"
          value={logLevelFilter}
          onChange={(event) => {
            jump();
            onLogLevelFilterChange(event.target.value as typeof logLevelFilter);
          }}
          className="min-h-11 min-w-0 rounded-xl border border-border bg-background px-2 text-sm"
        >
          <option value="all">All levels</option>
          <option value="debug">Debug</option>
          <option value="info">Info</option>
          <option value="warn">Warn</option>
          <option value="error">Error</option>
        </select>
        <span className="ml-auto flex items-center gap-1.5 text-xs font-medium" role="status">
          <span
            aria-hidden="true"
            className={cn('size-2 rounded-full', logStreamConnected ? 'bg-success' : 'bg-warning')}
          />
          {logStreamConnected ? 'Live' : 'Reconnecting'}
        </span>
        <details className="relative">
          <summary
            aria-label="Log options"
            className="flex size-11 cursor-pointer list-none items-center justify-center rounded-xl border border-border hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          >
            <MoreHorizontal aria-hidden="true" className="size-5" />
          </summary>
          <div className="absolute right-0 top-full z-10 mt-1 w-60 max-w-[calc(100vw-3.5rem)] rounded-xl border border-border bg-popover p-3 text-xs shadow-lg">
            <p className="font-medium">
              {entries.length} visible · Session {logSessionId.slice(0, 8) || '—'}
            </p>
            {logFilePath && (
              <p className="my-2 font-mono wrap-anywhere text-muted-foreground">{logFilePath}</p>
            )}
            <Button
              variant="outline"
              className="min-h-11 w-full"
              onClick={onRefreshTail}
              loading={isRefreshing}
            >
              <RefreshCcw aria-hidden="true" className="size-4" /> Refresh tail
            </Button>
          </div>
        </details>
      </div>
      {(logsError || sessionRestarted || expiredAnchor) && (
        <p
          role="status"
          className="border-b border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
        >
          {logsError ??
            (expiredAnchor
              ? 'Older entries expired from the visible tail.'
              : 'The runner restarted. Showing the new log session.')}
        </p>
      )}
      <div
        ref={viewportRef}
        role="region"
        aria-label="System log entries"
        tabIndex={0}
        onScroll={() => {
          rememberAnchor();
          tail.onScroll();
        }}
        className="h-[max(14rem,calc(100dvh-16rem))] overflow-auto overscroll-contain bg-background/50 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px] lg:h-[min(63dvh,44rem)]"
      >
        {!entries.length && (
          <p className="p-8 text-center text-sm text-muted-foreground">
            No log entries match this level.
          </p>
        )}
        {entries.map((entry, index) => (
          <details
            key={entry.id}
            data-log-id={entry.id}
            className="group border-b border-border/60 last:border-0"
            onToggle={(event) => {
              if (event.currentTarget.open) {
                rememberAnchor();
                tail.pause();
              }
            }}
          >
            <summary className="grid min-h-13 cursor-pointer list-none items-start gap-1 px-3 py-2.5 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px] lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-4">
              <span className="flex min-w-0 items-center gap-2">
                <Badge variant={levelVariant[entry.level]} className="font-mono uppercase">
                  {entry.level}
                </Badge>
                <time
                  dateTime={entry.timestamp}
                  className="text-xs tabular-nums text-muted-foreground"
                >
                  {formatDateTime(entry.timestamp, { includeSeconds: true })}
                </time>
              </span>
              <span className="min-w-0 wrap-anywhere text-sm leading-relaxed">{entry.message}</span>
            </summary>
            <div className="space-y-2 px-3 pb-3 text-xs text-muted-foreground">
              <p className="font-mono wrap-anywhere">
                {entry.component} · {entry.event} · PID {entry.pid}
              </p>
              {entry.data && (
                <pre className="rounded-xl border border-border bg-muted/35 p-3 font-mono whitespace-pre-wrap wrap-anywhere">
                  {formattedData[index]}
                </pre>
              )}
            </div>
          </details>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border/70 px-3">
        <span className="text-xs text-muted-foreground">
          {following ? 'Following latest' : 'Reading earlier entries'}
        </span>
        <Button variant="ghost" size="sm" onClick={jump} className="min-h-11 px-1.5">
          <ChevronsDown className="size-4" aria-hidden="true" /> Jump to latest
        </Button>
      </div>
    </section>
  );
}
