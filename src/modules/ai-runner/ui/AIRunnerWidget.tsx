'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, CalendarClock, CircleDot, Play, RefreshCw, Zap } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { WidgetCardSkeleton } from '@/components/ui/skeleton';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { AIRunnerRunDTO, AIRunnerScheduleDTO } from '@/modules/ai-runner/types';

import { formatRelative } from './utils';

const REQUEST_OPTIONS = {
  cache: 'no-store' as const,
  timeout: 8000,
  retries: 1,
  retryDelay: 250,
  retryOnStatuses: [502, 503, 504],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isRunList(value: unknown): value is AIRunnerRunDTO[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item._id === 'string' &&
        typeof item.promptContent === 'string' &&
        typeof item.status === 'string'
    )
  );
}

function isScheduleList(value: unknown): value is AIRunnerScheduleDTO[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item._id === 'string' &&
        (item.nextRunTime === undefined ||
          item.nextRunTime === null ||
          typeof item.nextRunTime === 'string')
    )
  );
}

interface FailedSection {
  label: string;
  hasData: boolean;
}

function formatLoadError(failedSections: FailedSection[], hasAnyData: boolean): string | null {
  if (failedSections.length === 0) return null;
  if (failedSections.length === 3) {
    return hasAnyData
      ? 'Unable to refresh AI runner data. Showing previous data.'
      : 'Unable to load AI runner data.';
  }
  const label = failedSections.map((section) => section.label).join(', ');
  const hasPreviousData = failedSections.some((section) => section.hasData);
  return hasPreviousData
    ? `Unable to refresh ${label}. Showing previous data.`
    : `Unable to load ${label}.`;
}

export default function AIRunnerWidget() {
  const [activeRuns, setActiveRuns] = useState<AIRunnerRunDTO[] | null>(null);
  const [recentRuns, setRecentRuns] = useState<AIRunnerRunDTO[] | null>(null);
  const [nextSchedule, setNextSchedule] = useState<AIRunnerScheduleDTO | null>(null);
  const [hasScheduleData, setHasScheduleData] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const hasActiveRef = useRef(false);
  const hasRecentRef = useRef(false);
  const hasScheduleRef = useRef(false);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const [activeResult, recentResult, scheduleResult] = await Promise.allSettled([
        resilientFetch('/api/modules/ai-runner/runs/active', {
          ...REQUEST_OPTIONS,
          signal: controller.signal,
        }),
        resilientFetch('/api/modules/ai-runner/runs?limit=5', {
          ...REQUEST_OPTIONS,
          signal: controller.signal,
        }),
        resilientFetch('/api/modules/ai-runner/schedules?enabled=true&limit=1', {
          ...REQUEST_OPTIONS,
          signal: controller.signal,
        }),
      ]);

      if (controller.signal.aborted) return;

      const failedSections: FailedSection[] = [];

      if (activeResult.status === 'fulfilled' && activeResult.value.ok) {
        const payload = await safeJson<unknown>(activeResult.value);
        if (controller.signal.aborted) return;
        if (isRunList(payload)) {
          setActiveRuns(payload);
          hasActiveRef.current = true;
        } else {
          failedSections.push({ label: 'active runs', hasData: hasActiveRef.current });
        }
      } else {
        failedSections.push({ label: 'active runs', hasData: hasActiveRef.current });
      }

      if (recentResult.status === 'fulfilled' && recentResult.value.ok) {
        const payload = await safeJson<{ runs?: unknown }>(recentResult.value);
        if (controller.signal.aborted) return;
        if (isRunList(payload?.runs)) {
          setRecentRuns(payload.runs);
          hasRecentRef.current = true;
        } else {
          failedSections.push({ label: 'recent runs', hasData: hasRecentRef.current });
        }
      } else {
        failedSections.push({ label: 'recent runs', hasData: hasRecentRef.current });
      }

      if (scheduleResult.status === 'fulfilled' && scheduleResult.value.ok) {
        const payload = await safeJson<unknown>(scheduleResult.value);
        if (controller.signal.aborted) return;
        if (isScheduleList(payload)) {
          setNextSchedule(payload[0] ?? null);
          setHasScheduleData(true);
          hasScheduleRef.current = true;
        } else {
          failedSections.push({ label: 'schedules', hasData: hasScheduleRef.current });
        }
      } else {
        failedSections.push({ label: 'schedules', hasData: hasScheduleRef.current });
      }

      const hasAnyData = hasActiveRef.current || hasRecentRef.current || hasScheduleRef.current;
      setLoadError(formatLoadError(failedSections, hasAnyData));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = window.setInterval(() => {
      void load();
    }, 10_000);
    return () => {
      window.clearInterval(interval);
      abortRef.current?.abort();
    };
  }, [load]);

  if (loading) {
    return <WidgetCardSkeleton />;
  }

  const activeCount = activeRuns?.length ?? null;
  const recentCount = recentRuns?.length ?? null;
  const hasAnyData = activeRuns !== null || recentRuns !== null || hasScheduleData;

  return (
    <Card className="border-border/60">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-primary" aria-hidden="true" />
            AI Runner
          </CardTitle>
          <Badge
            variant={activeCount !== null && activeCount > 0 ? 'success' : 'secondary'}
            className="text-[10px] tabular-nums"
          >
            {activeCount === null ? '—' : activeCount > 0 ? `${activeCount} active` : 'idle'}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {loadError && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <span className="min-w-0">{loadError}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] shrink-0"
              onClick={() => void load()}
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
              Retry
            </Button>
          </div>
        )}

        {hasAnyData && (
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="flex items-center gap-1.5 rounded-lg border border-border/40 bg-secondary/20 px-2.5 py-2 transition-colors hover:border-border/70 hover:bg-secondary/35">
              <CircleDot className="w-3 h-3 shrink-0 text-success" aria-hidden="true" />
              <span className="text-muted-foreground">Running</span>
              <span className="ml-auto font-semibold tabular-nums">{activeCount ?? '—'}</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-lg border border-border/40 bg-secondary/20 px-2.5 py-2 transition-colors hover:border-border/70 hover:bg-secondary/35">
              <Play className="w-3 h-3 shrink-0 text-primary" aria-hidden="true" />
              <span className="text-muted-foreground">Recent</span>
              <span className="ml-auto font-semibold tabular-nums">{recentCount ?? '—'}</span>
            </div>
            <div className="col-span-2 flex items-center gap-1.5 rounded-lg border border-border/40 bg-secondary/20 px-2.5 py-2 transition-colors hover:border-border/70 hover:bg-secondary/35">
              <CalendarClock className="w-3 h-3 shrink-0 text-warning" aria-hidden="true" />
              <span className="text-muted-foreground shrink-0">Next Schedule</span>
              <span className="ml-auto min-w-0 truncate font-semibold tabular-nums">
                {!hasScheduleData
                  ? '—'
                  : nextSchedule?.nextRunTime
                    ? formatRelative(nextSchedule.nextRunTime)
                    : 'None'}
              </span>
            </div>
          </div>
        )}

        {recentRuns !== null && recentRuns.length > 0 && (
          <div className="space-y-1.5">
            {recentRuns.slice(0, 3).map((run) => (
              <div
                key={run._id}
                className="flex min-w-0 items-center gap-2 rounded-lg border border-border/40 bg-secondary/40 px-3 py-2 text-xs transition-colors hover:border-border/70 hover:bg-secondary/60"
              >
                <Bot className="w-3 h-3 text-primary shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{run.promptContent.slice(0, 42)}</span>
                <Badge
                  variant={
                    run.status === 'completed'
                      ? 'success'
                      : run.status === 'running'
                        ? 'default'
                        : run.status === 'failed' ||
                            run.status === 'timeout' ||
                            run.status === 'killed'
                          ? 'destructive'
                          : 'warning'
                  }
                  className="ml-auto shrink-0 text-[10px]"
                >
                  {run.status}
                </Badge>
              </div>
            ))}
          </div>
        )}

        {recentRuns !== null && recentRuns.length === 0 && (
          <div className="rounded-lg border border-dashed border-border/60 bg-secondary/30 px-3 py-2.5 text-center text-xs text-muted-foreground">
            No AI runner activity yet
          </div>
        )}
      </CardContent>
    </Card>
  );
}
