'use client';

import { RefreshCw, Server } from 'lucide-react';
import type { DockerSnapshot } from '../../types';

interface DockerHeaderProps {
  snapshot: DockerSnapshot | null;
  refreshMs: number;
  onRefreshChange: (refreshMs: number) => void;
  onRefreshNow: () => void;
}

export function DockerHeader({
  snapshot,
  refreshMs,
  onRefreshChange,
  onRefreshNow,
}: DockerHeaderProps) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <Server className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere]">
            {snapshot?.daemon.name || 'Docker host'}
          </h2>
          <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`size-2 rounded-full ${snapshot?.daemonReachable ? 'bg-success' : 'bg-destructive'}`}
              />
              {!snapshot
                ? 'Status unavailable'
                : snapshot.daemonReachable
                  ? 'Daemon connected'
                  : 'Daemon unreachable'}
            </span>
            {snapshot && <span>Source: {snapshot.source}</span>}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 max-sm:w-full">
        <select
          aria-label="Refresh"
          className="h-11 min-w-0 rounded-lg border border-border bg-card px-2 text-sm max-sm:flex-1 focus-visible:outline-primary"
          value={refreshMs}
          onChange={(event) => onRefreshChange(Number(event.target.value))}
        >
          {[2, 5, 10].map((seconds) => (
            <option key={seconds} value={seconds * 1000}>
              Every {seconds}s
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onRefreshNow}
          className="flex h-11 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium hover:bg-muted max-sm:flex-1 focus-visible:outline-primary"
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          Refresh now
        </button>
      </div>
    </header>
  );
}
