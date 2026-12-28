'use client';

import { memo, useCallback, useState, useSyncExternalStore } from 'react';
import { ChevronRight, ListFilter, RefreshCcw, Search } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/Dialog';
import { useRunnerMobile } from '../useRunnerMobile';
import type { HistoryDetailSection } from '../types';
import { cn } from '@/lib/utils';
import type { AIRunnerProfileDTO, AIRunnerRunDTO, AIRunnerScheduleDTO } from '../types';
import {
  formatDateTime,
  formatDuration,
  formatMemory,
  formatRelative,
  getRunStatusVariant,
} from '../utils';

interface HistoryViewProps {
  runSearch: string;
  setRunSearch: (search: string) => void;
  historyStatusFilter: 'all' | AIRunnerRunDTO['status'];
  setHistoryStatusFilter: (status: 'all' | AIRunnerRunDTO['status']) => void;
  historyTriggerFilter: 'all' | AIRunnerRunDTO['triggeredBy'];
  setHistoryTriggerFilter: (trigger: 'all' | AIRunnerRunDTO['triggeredBy']) => void;
  historyProfileFilter: string;
  setHistoryProfileFilter: (profileId: string) => void;
  historyScheduleFilter: string;
  setHistoryScheduleFilter: (scheduleId: string) => void;
  profiles: AIRunnerProfileDTO[];
  profileMap: Record<string, AIRunnerProfileDTO>;
  schedules: AIRunnerScheduleDTO[];
  filteredHistoryRuns: AIRunnerRunDTO[];
  setHistoryRowRef: (runId: string, node: HTMLTableRowElement | null) => void;
  openRunDetail: (run: AIRunnerRunDTO, section?: HistoryDetailSection) => void;
  selectedRun: AIRunnerRunDTO | null;
  focusedHistoryRunId: string | null;
  loadAll: (search?: string) => Promise<void>;
  isActionPending: (key: string) => boolean;
  runExclusiveAction: (key: string, action: () => Promise<void>) => Promise<void>;
  getRunDisplayName: (run: AIRunnerRunDTO) => string;
  getRunContextLabel: (run: AIRunnerRunDTO) => string;
  promptMap: Record<string, { name: string }>;
}

function isLiveRunStatus(status: AIRunnerRunDTO['status']): boolean {
  return status === 'running' || status === 'queued' || status === 'retrying';
}

function usesLiveDuration(run: AIRunnerRunDTO): boolean {
  return (
    !(run.durationSeconds !== undefined && run.durationSeconds > 0) &&
    isLiveRunStatus(run.status) &&
    Boolean(run.startedAt ?? run.queuedAt)
  );
}

function formatRunDuration(run: AIRunnerRunDTO, now: number): string {
  if (usesLiveDuration(run)) {
    const startIso = run.startedAt ?? run.queuedAt;
    if (startIso) {
      const startMs = new Date(startIso).getTime();
      if (Number.isFinite(startMs)) {
        const seconds = Math.max(0, Math.floor((now - startMs) / 1000));
        return seconds === 0 ? '0s' : formatDuration(seconds);
      }
    }
  }
  return formatDuration(run.durationSeconds);
}

const tickerListeners = new Set<() => void>();
let tickerInterval: number | null = null;
let tickerNow = 0;

function noopSubscribe(): () => void {
  return () => {};
}

function subscribeToTicker(listener: () => void): () => void {
  tickerListeners.add(listener);
  if (tickerInterval === null && typeof window !== 'undefined') {
    tickerNow = Date.now();
    tickerInterval = window.setInterval(() => {
      tickerNow = Date.now();
      for (const callback of tickerListeners) {
        callback();
      }
    }, 1000);
  }
  return () => {
    tickerListeners.delete(listener);
    if (tickerListeners.size === 0) {
      if (tickerInterval !== null && typeof window !== 'undefined') {
        window.clearInterval(tickerInterval);
        tickerInterval = null;
      }
      tickerNow = 0;
    }
  };
}

function getTickerSnapshot(): number {
  return tickerNow || Date.now();
}

function getTickerServerSnapshot(): number {
  return 0;
}

function RunDuration({ run }: { run: AIRunnerRunDTO }) {
  const isLive = usesLiveDuration(run);
  const now = useSyncExternalStore(
    isLive ? subscribeToTicker : noopSubscribe,
    isLive ? getTickerSnapshot : getTickerServerSnapshot,
    getTickerServerSnapshot
  );
  return <>{formatRunDuration(run, now)}</>;
}

interface HistoryRunRowProps {
  run: AIRunnerRunDTO;
  isSelected: boolean;
  isFocused: boolean;
  profileMap: Record<string, AIRunnerProfileDTO>;
  onSetRef: (runId: string, node: HTMLTableRowElement | null) => void;
  onOpenRun: (run: AIRunnerRunDTO) => void;
  getRunDisplayName: (run: AIRunnerRunDTO) => string;
  getRunContextLabel: (run: AIRunnerRunDTO) => string;
  getRunStatusVariant: (
    status: AIRunnerRunDTO['status']
  ) => 'success' | 'warning' | 'destructive' | 'default' | 'outline';
  promptMap: Record<string, { name: string }>;
}

const HistoryRunRow = memo(function HistoryRunRow({
  run,
  isSelected,
  isFocused,
  profileMap,
  onSetRef,
  onOpenRun,
  getRunDisplayName,
  getRunContextLabel,
  getRunStatusVariant,
  promptMap,
}: HistoryRunRowProps) {
  const handleRowRef = useCallback(
    (node: HTMLTableRowElement | null) => {
      onSetRef(run._id, node);
    },
    [onSetRef, run._id]
  );

  return (
    <tr
      key={run._id}
      ref={handleRowRef}
      tabIndex={0}
      onClick={() => onOpenRun(run)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpenRun(run);
        }
      }}
      className={cn(
        'cursor-pointer border-b border-border/40 transition-colors hover:bg-accent/30 focus:outline-none focus:ring-2 focus:ring-ring/40',
        isSelected && 'bg-primary/5',
        isFocused && 'bg-primary/10'
      )}
    >
      <td className="px-4 py-3 align-top">
        <Badge variant={getRunStatusVariant(run.status)}>{run.status}</Badge>
      </td>
      <td className="px-4 py-3 align-top">
        <div className="max-w-[220px]">
          <p className="truncate font-medium">{getRunDisplayName(run)}</p>
          <p className="truncate text-xs text-muted-foreground">{getRunContextLabel(run)}</p>
        </div>
      </td>
      <td className="px-4 py-3 align-top">
        <div className="max-w-[280px]">
          <p className="truncate">{run.promptContent.slice(0, 80)}</p>
          <p className="truncate text-xs text-muted-foreground">
            {run.promptId ? promptMap[run.promptId]?.name || 'Saved prompt' : 'Inline prompt'}
          </p>
        </div>
      </td>
      <td className="px-4 py-3 align-top">
        {profileMap[run.agentProfileId]?.name || 'Unknown profile'}
      </td>
      <td className="px-4 py-3 align-top">
        <Badge variant="outline">{run.triggeredBy}</Badge>
      </td>
      <td className="px-4 py-3 align-top">
        <span className="block max-w-[220px] truncate text-xs text-muted-foreground">
          {run.temporaryCopyEnabled && 'Temporary Copy · '}
          {run.workingDirectory}
        </span>
      </td>
      <td className="px-4 py-3 align-top">
        <div>
          <p>{formatDateTime(run.startedAt ?? run.queuedAt)}</p>
          <p className="text-xs text-muted-foreground">
            {formatRelative(run.startedAt ?? run.queuedAt)}
          </p>
        </div>
      </td>
      <td className="px-4 py-3 align-top tabular-nums">
        <RunDuration run={run} />
      </td>
      <td className="px-4 py-3 align-top">{run.exitCode === undefined ? '—' : run.exitCode}</td>
      <td className="px-4 py-3 align-top">
        <div className="text-xs text-muted-foreground">
          <p>CPU {run.resourceUsage?.peakCpuPercent?.toFixed(1) ?? '—'}%</p>
          <p>Mem {formatMemory(run.resourceUsage?.peakMemoryBytes)}</p>
        </div>
      </td>
    </tr>
  );
});

export function HistoryView({
  runSearch,
  setRunSearch,
  historyStatusFilter,
  setHistoryStatusFilter,
  historyTriggerFilter,
  setHistoryTriggerFilter,
  historyProfileFilter,
  setHistoryProfileFilter,
  historyScheduleFilter,
  setHistoryScheduleFilter,
  profiles,
  profileMap,
  schedules,
  filteredHistoryRuns,
  setHistoryRowRef,
  openRunDetail,
  selectedRun,
  focusedHistoryRunId,
  loadAll,
  isActionPending,
  runExclusiveAction,
  getRunDisplayName,
  getRunContextLabel,
  promptMap,
}: HistoryViewProps) {
  const mobile = useRunnerMobile();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = [
    historyStatusFilter,
    historyTriggerFilter,
    historyProfileFilter,
    historyScheduleFilter,
  ].filter((value) => value !== 'all').length;
  const searchControl = (
    <label className="space-y-1">
      <span className="sr-only lg:not-sr-only lg:text-xs lg:font-medium lg:text-muted-foreground">
        Search
      </span>
      <Input
        value={runSearch}
        onChange={(event) => setRunSearch(event.target.value)}
        placeholder={mobile ? 'Search runs' : 'Prompt, command, profile, workspace'}
        icon={<Search className="w-4 h-4" />}
      />
    </label>
  );
  const filters = (
    <>
      <label className="space-y-1">
        <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
          <ListFilter className="w-3.5 h-3.5" />
          Status
        </span>
        <select
          value={historyStatusFilter}
          onChange={(event) =>
            setHistoryStatusFilter(event.target.value as typeof historyStatusFilter)
          }
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/40"
        >
          <option value="all">All statuses</option>
          <option value="queued">Queued</option>
          <option value="running">Running</option>
          <option value="retrying">Retrying</option>
          <option value="skipped">Skipped</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
          <option value="timeout">Timed out</option>
          <option value="killed">Killed</option>
        </select>
      </label>

      <label className="space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Trigger</span>
        <select
          value={historyTriggerFilter}
          onChange={(event) =>
            setHistoryTriggerFilter(event.target.value as typeof historyTriggerFilter)
          }
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/40"
        >
          <option value="all">All triggers</option>
          <option value="manual">Manual</option>
          <option value="schedule">Schedule</option>
          <option value="autoflow">AutoFlow</option>
        </select>
      </label>

      <label className="space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Profile</span>
        <select
          value={historyProfileFilter}
          onChange={(event) => setHistoryProfileFilter(event.target.value)}
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/40"
        >
          <option value="all">All profiles</option>
          {profiles.map((profile) => (
            <option key={profile._id} value={profile._id}>
              {profile.name}
            </option>
          ))}
        </select>
      </label>

      <label className="space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Schedule</span>
        <select
          value={historyScheduleFilter}
          onChange={(event) => setHistoryScheduleFilter(event.target.value)}
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/40"
        >
          <option value="all">All schedules</option>
          <option value="none">No schedule</option>
          {schedules.map((schedule) => (
            <option key={schedule._id} value={schedule._id}>
              {schedule.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );

  if (mobile) {
    return (
      <section id="runner-tab-history" aria-label="History" className="space-y-2">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 pb-1">
          {searchControl}
          <Button
            variant="outline"
            className="min-h-11 rounded-xl"
            onClick={() => setFiltersOpen(true)}
          >
            <ListFilter aria-hidden="true" className="size-4" />
            Filters{filterCount ? ` (${filterCount})` : ''}
          </Button>
        </div>
        <Dialog
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          title="Filter runs"
          className="items-end p-0"
          contentClassName="w-full max-w-none rounded-b-none pb-[env(safe-area-inset-bottom)]"
          footer={
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setHistoryStatusFilter('all');
                  setHistoryTriggerFilter('all');
                  setHistoryProfileFilter('all');
                  setHistoryScheduleFilter('all');
                }}
              >
                Clear filters
              </Button>
              <Button onClick={() => setFiltersOpen(false)}>Show runs</Button>
            </>
          }
        >
          <div className="grid gap-3">{filters}</div>
        </Dialog>
        {filteredHistoryRuns.map((run) => (
          <button
            key={run._id}
            type="button"
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              openRunDetail(run, 'output');
            }}
            className="grid min-h-20 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-border/70 bg-card px-3.5 py-3 text-left shadow-sm transition-colors hover:border-primary/40 hover:bg-accent/30 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="min-w-0 space-y-1.5">
              <span className="block text-sm leading-snug font-semibold wrap-anywhere">
                {getRunDisplayName(run)}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {getRunContextLabel(run)} · {formatRelative(run.startedAt ?? run.queuedAt)}
              </span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="flex flex-col items-end gap-1.5">
                <Badge variant={getRunStatusVariant(run.status)}>{run.status}</Badge>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {run.status === 'failed' && run.exitCode !== undefined ? (
                    `Exit ${run.exitCode}`
                  ) : (
                    <RunDuration run={run} />
                  )}
                </span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
            </span>
          </button>
        ))}
        {!filteredHistoryRuns.length && (
          <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            No runs match the current history filters.
          </p>
        )}
      </section>
    );
  }

  return (
    <div
      id="runner-tab-history"
      role="tabpanel"
      aria-labelledby="tab-history"
      className="space-y-5"
    >
      <Card className="border-border/60">
        <CardContent className="p-0">
          <div className="border-b border-border/60 px-5 py-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="grid flex-1 gap-3 xl:grid-cols-[minmax(260px,1.4fr)_repeat(4,minmax(0,1fr))]">
                {searchControl}
                {filters}
              </div>

              <Button
                variant="outline"
                onClick={() => void runExclusiveAction('history:refresh', () => loadAll(runSearch))}
                loading={isActionPending('history:refresh')}
                className="h-10 shrink-0 self-end"
              >
                <RefreshCcw className="w-4 h-4" />
                Refresh
              </Button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="border-b border-border/60 bg-secondary/20 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">Status</th>
                  <th className="px-4 py-3 text-left font-medium">Run</th>
                  <th className="px-4 py-3 text-left font-medium">Prompt</th>
                  <th className="px-4 py-3 text-left font-medium">Profile</th>
                  <th className="px-4 py-3 text-left font-medium">Trigger</th>
                  <th className="px-4 py-3 text-left font-medium">Workspace</th>
                  <th className="px-4 py-3 text-left font-medium">Started</th>
                  <th className="px-4 py-3 text-left font-medium">Duration</th>
                  <th className="px-4 py-3 text-left font-medium">Exit</th>
                  <th className="px-4 py-3 text-left font-medium">Resources</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistoryRuns.map((run) => (
                  <HistoryRunRow
                    key={run._id}
                    run={run}
                    isSelected={selectedRun?._id === run._id}
                    isFocused={focusedHistoryRunId === run._id}
                    profileMap={profileMap}
                    onSetRef={setHistoryRowRef}
                    onOpenRun={openRunDetail}
                    getRunDisplayName={getRunDisplayName}
                    getRunContextLabel={getRunContextLabel}
                    getRunStatusVariant={getRunStatusVariant}
                    promptMap={promptMap}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {filteredHistoryRuns.length === 0 && (
            <div className="px-6 py-16 text-center text-sm text-muted-foreground">
              No runs match the current history filters.
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
