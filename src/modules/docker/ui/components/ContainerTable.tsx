'use client';

import { memo, Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Trash2, Search, Box } from 'lucide-react';
import { DockerStats, matchesState, type ContainerFilter } from './DockerStats';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn, formatBytes, relativeTime } from '@/lib/utils';
import type { DockerContainerSummary, DockerSnapshot } from '../../types';

interface ContainerTableProps {
  snapshot: DockerSnapshot | null;
  expandedId: string | null;
  pendingActionId: string | null;
  onExpand: (id: string | null) => void;
  onAction: (id: string, action: 'start' | 'stop' | 'restart' | 'remove') => void;
  onLogs: (id: string, name: string) => void;
  onExec: (id: string, name: string) => void;
}

const EMPTY_CONTAINERS: DockerContainerSummary[] = [];

function statusVariant(state: string): 'success' | 'warning' | 'destructive' {
  if (state === 'running') return 'success';
  if (state === 'paused' || state === 'restarting') return 'warning';
  return 'destructive';
}

interface ContainerRowProps {
  container: DockerContainerSummary;
  expanded: boolean;
  isPending: boolean;
  onExpand: (id: string | null) => void;
  onAction: (id: string, action: 'start' | 'stop' | 'restart' | 'remove') => void;
  onLogs: (id: string, name: string) => void;
  onExec: (id: string, name: string) => void;
}

const ContainerRow = memo(function ContainerRow({
  container,
  expanded,
  isPending,
  onExpand,
  onAction,
  onLogs,
  onExec,
}: ContainerRowProps) {
  return (
    <Fragment>
      <tr
        className={cn(
          'group align-middle hover:bg-muted/30 @max-[58rem]:grid @max-[58rem]:grid-cols-[1fr_auto] @max-[58rem]:items-center @max-[58rem]:p-3',
          expanded && 'bg-muted/10 border-l-2 border-primary'
        )}
      >
        <td className="min-w-0 @min-[58rem]:py-2 @min-[58rem]:px-4">
          <button
            type="button"
            className="flex min-h-[48px] items-center gap-3 text-left w-full"
            onClick={() => onExpand(expanded ? null : container.id)}
            aria-expanded={expanded}
            aria-label={`${expanded ? 'Collapse' : 'Expand'} details for ${container.name}`}
          >
            <div className="shrink-0">
              {expanded ? (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              )}
            </div>
            <div>
              <div className="font-medium [overflow-wrap:anywhere] text-foreground group-hover:text-primary transition-colors">
                {container.name}
              </div>
              <div className="text-xs font-mono text-muted-foreground [overflow-wrap:anywhere]">
                {container.id.slice(0, 12)}
              </div>
            </div>
          </button>
        </td>
        <td className="text-xs text-muted-foreground [overflow-wrap:anywhere] @max-[58rem]:order-3 @max-[58rem]:col-span-2 @max-[58rem]:pl-7 @min-[58rem]:px-3">
          {container.image}
        </td>
        <td className="px-3">
          <Badge variant={statusVariant(container.state)} className="capitalize">
            {container.state}
          </Badge>
        </td>
        <td className="px-3 text-xs font-mono [overflow-wrap:anywhere] @max-[58rem]:hidden">
          {container.ports.join(', ') || '—'}
        </td>
        <td className="px-3 text-xs text-muted-foreground whitespace-nowrap @max-[58rem]:hidden">
          {relativeTime(container.createdAt)}
        </td>
        <td className="px-3 text-xs text-muted-foreground [overflow-wrap:anywhere] @max-[68rem]:hidden">
          {container.networks.join(', ') || '—'}
        </td>
        <td className="@max-[58rem]:order-4 @max-[58rem]:col-span-2 @max-[58rem]:pt-2 @min-[58rem]:pr-3">
          <div className="flex flex-wrap items-center gap-1 @min-[58rem]:justify-end @max-[58rem]:[&>button]:min-h-11 @max-[58rem]:[&>button]:min-w-11 @max-[22rem]:[&>button]:px-1">
            <Button
              size="sm"
              variant="outline"
              className="px-2"
              disabled={isPending}
              onClick={() =>
                onAction(container.id, container.state === 'running' ? 'stop' : 'start')
              }
            >
              {container.state === 'running' ? 'Stop' : 'Start'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 px-2 text-xs"
              disabled={isPending}
              onClick={() => onAction(container.id, 'restart')}
            >
              Restart
            </Button>
            <div className="w-px h-4 bg-border/40 mx-0.5 @max-[22rem]:hidden" />
            <Button
              size="sm"
              variant="ghost"
              className="h-8 px-2 text-xs hover:bg-primary/10 hover:text-primary transition-colors"
              onClick={() => onLogs(container.id, container.name)}
            >
              Logs
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-8 px-2 text-xs hover:bg-primary/10 hover:text-primary transition-colors"
              onClick={() => onExec(container.id, container.name)}
            >
              Exec
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-8 w-8 p-0 text-destructive hover:bg-destructive/10 @max-[58rem]:ml-auto"
              disabled={isPending}
              onClick={() => onAction(container.id, 'remove')}
              aria-label={`Remove container ${container.name}`}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className="border-t border-border bg-muted/20 @max-[58rem]:block">
          <td colSpan={7} className="block p-3 @min-[58rem]:table-cell @min-[58rem]:p-5">
            <div className="grid gap-4 @min-[58rem]:grid-cols-3 [overflow-wrap:anywhere]">
              <div className="space-y-3">
                <h4 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                  <span className="w-1 h-1 rounded-full bg-primary" />
                  Live metrics
                </h4>
                <div className="rounded-xl border border-border/60 bg-background/50 p-4 space-y-2.5 shadow-inner">
                  <div className="flex justify-between items-center gap-2 text-xs">
                    <span className="text-muted-foreground">CPU usage</span>
                    <span className="font-mono font-bold">{container.cpuPercent.toFixed(1)}%</span>
                  </div>
                  <div className="flex justify-between items-center gap-2 text-xs">
                    <span className="text-muted-foreground">Memory %</span>
                    <span className="font-mono font-bold">
                      {container.memoryPercent.toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-2 text-xs">
                    <span className="text-muted-foreground">Memory footprint</span>
                    <span className="font-mono">
                      {formatBytes(container.memoryUsageBytes)} /{' '}
                      {formatBytes(container.memoryLimitBytes)}
                    </span>
                  </div>
                  <div className="h-px bg-border/40 my-1" />
                  <div className="flex justify-between items-center gap-2 text-xs">
                    <span className="text-muted-foreground">Block reads</span>
                    <span className="font-mono">{formatBytes(container.blockReadBytes)}</span>
                  </div>
                  <div className="flex justify-between items-center gap-2 text-xs">
                    <span className="text-muted-foreground">Block writes</span>
                    <span className="font-mono">{formatBytes(container.blockWriteBytes)}</span>
                  </div>
                </div>
              </div>
              <div className="space-y-3">
                <h4 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                  <span className="w-1 h-1 rounded-full bg-accent" />
                  Connectivity & mountpoints
                </h4>
                <div className="rounded-xl border border-border/60 bg-background/50 p-4 space-y-3.5 shadow-inner overflow-hidden">
                  <div>
                    <p className="text-xs text-muted-foreground @min-[58rem]:hidden">
                      Created {relativeTime(container.createdAt)}
                    </p>
                    <p className="text-[10px] font-semibold text-muted-foreground mb-1">Ports</p>
                    <p className="text-xs font-mono">
                      {container.ports.join(', ') || 'No published ports'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold text-muted-foreground mb-1">Networks</p>
                    <p className="text-xs font-mono">
                      {container.networks.join(', ') || 'No networks'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold text-muted-foreground mb-1">Volumes</p>
                    <div className="text-[10px] font-mono leading-relaxed max-h-24 overflow-y-auto space-y-1">
                      {container.mounts.length > 0
                        ? container.mounts.map((mount) => (
                            <div
                              key={`${mount.source}-${mount.destination}`}
                              className="bg-muted/40 p-1 rounded"
                            >
                              {mount.source} <span className="text-primary italic">→</span>{' '}
                              {mount.destination}
                            </div>
                          ))
                        : 'No mounts found'}
                    </div>
                  </div>
                </div>
              </div>
              <div className="space-y-3">
                <h4 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                  <span className="w-1 h-1 rounded-full bg-warning" />
                  Environment profile
                </h4>
                <div className="max-h-56 overflow-y-auto rounded-xl border border-border/60 bg-card p-3 font-mono text-[10px] text-muted-foreground shadow-inner custom-scrollbar">
                  {container.env.length > 0
                    ? container.env.map((entry) => (
                        <div
                          key={entry}
                          className="py-1 border-b border-border/20 last:border-0 hover:bg-muted/40 transition-colors"
                        >
                          {entry}
                        </div>
                      ))
                    : 'No environment variables reported'}
                </div>
              </div>
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
});

export const ContainerTable = memo(function ContainerTable({
  snapshot,
  expandedId,
  pendingActionId,
  onExpand,
  onAction,
  onLogs,
  onExec,
}: ContainerTableProps) {
  const [filter, setFilter] = useState<ContainerFilter>('All');
  const [query, setQuery] = useState('');
  const containers = snapshot?.containers ?? EMPTY_CONTAINERS;
  const search = query.trim().toLowerCase();
  const rows = useMemo(
    () =>
      containers.filter(
        (c) =>
          matchesState(c.state, filter) &&
          [c.name, c.id, c.image].some((text) => text.toLowerCase().includes(search))
      ),
    [containers, filter, search]
  );
  return (
    <section
      className="overflow-hidden rounded-xl border border-border bg-card text-card-foreground"
      data-testid="docker-containers-table"
      aria-label="Containers"
    >
      {containers.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
          <DockerStats containers={containers} active={filter} onChange={setFilter} />
          <label className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:ring-2 focus-within:ring-primary @min-[44rem]:w-64">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              type="search"
              aria-label="Search containers"
              placeholder="Name, image or ID"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full min-w-0 bg-transparent text-sm outline-none"
            />
          </label>
        </div>
      )}
      {!containers.length ? (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <Box className="size-7 text-muted-foreground" />
          <h3 className="font-semibold">
            {snapshot?.daemonReachable
              ? 'No containers on this host'
              : 'Container data unavailable'}
          </h3>
          {snapshot?.daemonReachable && (
            <p className="text-sm text-muted-foreground">
              Containers will appear here when you create them.
            </p>
          )}
        </div>
      ) : !rows.length ? (
        <div className="py-6 text-center text-sm">
          <p>No matching containers</p>
          <button
            type="button"
            className="min-h-11 text-primary"
            onClick={() => {
              setQuery('');
              setFilter('All');
            }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <table aria-label="Containers" className="w-full text-sm @max-[58rem]:block">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground @max-[58rem]:hidden">
            <tr>
              <th className="py-3 px-4">Container</th>
              <th className="px-3">Image</th>
              <th className="px-3">Status</th>
              <th className="px-3">Ports</th>
              <th className="px-3">Created</th>
              <th className="px-3 @max-[68rem]:hidden">Networks</th>
              <th className="pr-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border @max-[58rem]:block">
            {rows.map((container) => (
              <ContainerRow
                key={container.id}
                container={container}
                expanded={expandedId === container.id}
                isPending={pendingActionId === container.id}
                onExpand={onExpand}
                onAction={onAction}
                onLogs={onLogs}
                onExec={onExec}
              />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
});
