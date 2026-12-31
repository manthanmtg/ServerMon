'use client';

import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  X,
  Clock,
  Terminal,
  CheckCircle2,
  XCircle,
  AlertCircle,
  LoaderCircle,
  History,
  ChevronRight,
  ArrowLeft,
  RefreshCw,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AutoscrollButton } from '@/components/ui/AutoscrollButton';
import type { UpdateRunStatus, UpdateRunType } from '@/types/updates';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';
import { cn, formatDuration } from '@/lib/utils';

const REQUEST_TIMEOUT_MS = 10_000;
const RETRY_DELAY_MS = 500;
const RETRY_STATUSES = [502, 503, 504];

const RUN_DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const RUN_TIME_FORMATTER = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
});

function formatRunTimestamp(timestamp: string): { date: string; time: string } {
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) {
    return { date: 'Invalid Date', time: 'Invalid Date' };
  }
  return {
    date: RUN_DATE_FORMATTER.format(parsed),
    time: RUN_TIME_FORMATTER.format(parsed),
  };
}

const VALID_UPDATE_STATUSES = new Set<UpdateRunStatus['status']>([
  'running',
  'completed',
  'failed',
  'skipped',
  'unknown',
]);

function isUpdateRunStatus(value: unknown): value is UpdateRunStatus {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.runId === 'string' &&
    candidate.runId.length > 0 &&
    typeof candidate.timestamp === 'string' &&
    typeof candidate.startedAt === 'string' &&
    typeof candidate.status === 'string' &&
    VALID_UPDATE_STATUSES.has(candidate.status as UpdateRunStatus['status']) &&
    typeof candidate.pid === 'number' &&
    (candidate.exitCode === null || typeof candidate.exitCode === 'number')
  );
}

function isUpdateRunList(value: unknown): value is UpdateRunStatus[] {
  return Array.isArray(value) && value.every(isUpdateRunStatus);
}

function extractApiError(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const message = (value as { error?: unknown }).error;
  return typeof message === 'string' && message.trim().length > 0 ? message : null;
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback;
}

interface UpdateHistoryModalProps {
  onClose: () => void;
  type?: Extract<UpdateRunType, 'servermon' | 'agent'>;
}

export default function UpdateHistoryModal({ onClose, type }: UpdateHistoryModalProps) {
  const [runs, setRuns] = useState<UpdateRunStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedRun, setSelectedRun] = useState<UpdateRunStatus | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const logContainerRef = useRef<HTMLPreElement | null>(null);
  const pollingIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const listRequestIdRef = useRef(0);
  const detailRequestIdRef = useRef(0);
  const lastDetailRunIdRef = useRef<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const hasRunningRun = useMemo(() => runs.some((r) => r.status === 'running'), [runs]);
  const formattedTimestamps = useMemo(
    () => new Map(runs.map((run) => [run.runId, formatRunTimestamp(run.timestamp)])),
    [runs]
  );
  const shouldTrackElapsedTime = !selectedRun && hasRunningRun;

  useEffect(() => {
    if (!shouldTrackElapsedTime) return;

    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [shouldTrackElapsedTime]);

  useEffect(() => {
    return () => {
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    };
  }, []);

  const loadRuns = useCallback(
    async (isSilent = false) => {
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;
      const requestId = ++listRequestIdRef.current;

      if (!isSilent) {
        setLoading(true);
        setListError(null);
      }
      try {
        const res = await resilientFetch(
          type
            ? `/api/system/update/history?type=${encodeURIComponent(type)}`
            : '/api/system/update/history',
          {
            timeout: REQUEST_TIMEOUT_MS,
            retries: isSilent ? 0 : 1,
            retryDelay: RETRY_DELAY_MS,
            retryOnStatuses: RETRY_STATUSES,
            signal: controller.signal,
          }
        );
        if (controller.signal.aborted || listRequestIdRef.current !== requestId) return;

        const data = await safeJson<unknown>(res);
        if (controller.signal.aborted || listRequestIdRef.current !== requestId) return;

        if (!res.ok) {
          setListError(extractApiError(data) ?? `Failed to load update history (${res.status}).`);
          return;
        }
        if (!isUpdateRunList(data)) {
          setListError('Received an invalid update history response.');
          return;
        }
        setRuns(data);
        setListError(null);
      } catch (err) {
        if (
          isAbortError(err) ||
          controller.signal.aborted ||
          listRequestIdRef.current !== requestId
        ) {
          return;
        }
        setListError(getErrorMessage(err, 'Failed to load update history.'));
      } finally {
        if (!isSilent && listRequestIdRef.current === requestId && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [type]
  );

  const loadDetails = useCallback(async (runId: string, isSilent = false) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    const requestId = ++detailRequestIdRef.current;
    lastDetailRunIdRef.current = runId;

    if (!isSilent) {
      setDetailsLoading(true);
      setDetailsError(null);
    }
    try {
      const res = await resilientFetch(`/api/system/update/history/${encodeURIComponent(runId)}`, {
        timeout: REQUEST_TIMEOUT_MS,
        retries: isSilent ? 0 : 1,
        retryDelay: RETRY_DELAY_MS,
        retryOnStatuses: RETRY_STATUSES,
        signal: controller.signal,
      });
      if (controller.signal.aborted || detailRequestIdRef.current !== requestId) return;

      const data = await safeJson<unknown>(res);
      if (controller.signal.aborted || detailRequestIdRef.current !== requestId) return;

      if (!res.ok) {
        setDetailsError(extractApiError(data) ?? `Failed to load update log (${res.status}).`);
        return;
      }
      if (!isUpdateRunStatus(data)) {
        setDetailsError('Received an invalid update log response.');
        return;
      }
      setSelectedRun(data);
      setDetailsError(null);
    } catch (err) {
      if (
        isAbortError(err) ||
        controller.signal.aborted ||
        detailRequestIdRef.current !== requestId
      ) {
        return;
      }
      setDetailsError(getErrorMessage(err, 'Failed to load update log.'));
    } finally {
      if (!isSilent && detailRequestIdRef.current === requestId && !controller.signal.aborted) {
        setDetailsLoading(false);
      }
    }
  }, []);

  const handleBackToList = useCallback(() => {
    detailAbortRef.current?.abort();
    detailRequestIdRef.current += 1;
    lastDetailRunIdRef.current = null;
    setSelectedRun(null);
    setDetailsError(null);
    setDetailsLoading(false);
  }, []);

  useEffect(() => {
    void loadRuns();

    const listPolling = setInterval(() => {
      if (hasRunningRun) {
        void loadRuns(true);
      }
    }, 5000);

    return () => {
      clearInterval(listPolling);
    };
  }, [hasRunningRun, loadRuns]);

  useEffect(() => {
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }

    if (selectedRun?.status === 'running') {
      pollingIntervalRef.current = setInterval(() => {
        void loadDetails(selectedRun.runId, true);
      }, 2000);
    }

    return () => {
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    };
  }, [loadDetails, selectedRun?.status, selectedRun?.runId]);

  useEffect(() => {
    if (autoScroll && logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [selectedRun?.logContent, autoScroll]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 lg:p-8">
      <button
        type="button"
        aria-label="Close update history"
        className="absolute inset-0 bg-background/60 backdrop-blur-sm transition-all duration-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        onClick={onClose}
      />

      <div className="relative w-full max-w-4xl h-[85vh] flex flex-col rounded-[2.5rem] border border-white/10 bg-card/75 backdrop-blur-xl shadow-[0_32px_64px_-16px_rgba(0,0,0,0.5)] overflow-hidden animate-in fade-in zoom-in-95 duration-500">
        {/* Header */}
        <div className="flex items-center justify-between p-6 sm:px-8 border-b border-white/5 bg-white/5 shrink-0">
          <div className="flex items-center gap-5">
            {selectedRun && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleBackToList}
                aria-label="Back to update history list"
                className="h-11 w-11 min-h-[44px] min-w-[44px] sm:h-10 sm:w-10 p-0 rounded-2xl hover:bg-white/10 transition-all active:scale-90"
              >
                <ArrowLeft className="w-5 h-5" />
              </Button>
            )}
            <div className="p-3.5 rounded-2xl bg-primary/10 border border-primary/20 shadow-[0_0_20px_rgba(var(--primary),0.1)]">
              <History className="w-6 h-6 text-primary" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-foreground tracking-tight sm:text-2xl">
                {selectedRun ? 'Update Log' : getHistoryTitle(type)}
              </h2>
              <p className="text-[10px] text-muted-foreground uppercase tracking-[0.25em] font-black opacity-50">
                {selectedRun ? `RUN ID: ${selectedRun.runId}` : getHistorySubtitle(type)}
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Close modal"
            onClick={onClose}
            className="h-11 w-11 min-h-[44px] min-w-[44px] sm:h-10 sm:w-10 p-0 rounded-2xl border border-white/5 hover:bg-destructive/10 hover:text-destructive hover:border-destructive/20 transition-all active:scale-90"
          >
            <X className="w-5 h-5" />
          </Button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-hidden min-h-0 flex flex-col">
          {selectedRun ? (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="p-4 sm:px-6 border-b border-white/5 bg-white/[0.02] flex flex-wrap items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-6">
                  <div className="flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-muted-foreground opacity-50" />
                    <span className="text-[13px] text-foreground/80 font-bold font-mono">
                      {new Date(selectedRun.startedAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge
                      variant={
                        selectedRun.status === 'completed'
                          ? 'success'
                          : selectedRun.status === 'running' || selectedRun.status === 'unknown'
                            ? 'warning'
                            : 'destructive'
                      }
                      className={cn(
                        'h-6 text-[10px] px-3 rounded-full font-black uppercase tracking-widest border-0 shadow-lg',
                        selectedRun.status === 'running' &&
                          'animate-pulse shadow-[0_0_15px_rgba(var(--warning),0.4)]'
                      )}
                    >
                      {selectedRun.status === 'unknown' ? 'Outcome unknown' : selectedRun.status}
                    </Badge>
                    {selectedRun.status === 'running' && (
                      <div className="flex items-center gap-2 px-3 h-6 rounded-full bg-primary/10 border border-primary/30 shadow-[0_0_12px_rgba(var(--primary),0.2)]">
                        <div className="w-2 h-2 rounded-full bg-primary animate-ping" />
                        <span className="text-[9px] font-black text-primary uppercase tracking-[0.2em]">
                          Live
                        </span>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-4 ml-auto">
                  <AutoscrollButton enabled={autoScroll} onToggle={setAutoScroll} />
                  {selectedRun.exitCode !== null && (
                    <span className="text-[11px] font-mono font-black text-muted-foreground bg-white/5 p-1.5 px-3 rounded-xl border border-white/5 uppercase tracking-tighter">
                      Exit {selectedRun.exitCode}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex-1 bg-[#050505]/60 relative min-h-0 flex flex-col">
                {detailsError && (
                  <div
                    role="alert"
                    className="mx-6 mt-4 flex items-center justify-between gap-3 rounded-2xl border border-warning/30 bg-warning/10 px-4 py-3 text-xs text-warning shrink-0"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span className="truncate">{detailsError}</span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void loadDetails(selectedRun.runId)}
                      className="shrink-0"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Retry
                    </Button>
                  </div>
                )}
                {detailsLoading ? (
                  <div className="flex flex-col items-center justify-center h-full gap-5">
                    <div className="relative">
                      <div className="absolute inset-0 bg-primary/30 blur-2xl rounded-full animate-pulse" />
                      <LoaderCircle className="w-12 h-12 animate-spin text-primary relative z-10" />
                    </div>
                    <span className="text-xs font-black uppercase tracking-[0.4em] text-muted-foreground/30 animate-pulse">
                      Synchronizing Logs
                    </span>
                  </div>
                ) : (
                  <pre
                    ref={logContainerRef}
                    className="p-6 sm:p-8 flex-1 min-h-0 font-mono text-[13px] leading-[1.8] text-zinc-400 whitespace-pre-wrap break-all focus:outline-none overflow-y-auto custom-scrollbar selection:bg-primary/40 scroll-smooth"
                  >
                    {selectedRun.logContent || 'No log output available for this run.'}
                    {selectedRun.status === 'running' && (
                      <div className="mt-6 flex items-center gap-4 text-warning/80 font-black animate-pulse bg-warning/5 p-4 rounded-2xl border border-warning/10 max-w-fit shadow-lg shadow-warning/5">
                        <Terminal className="w-5 h-5" />
                        <span className="tracking-[0.2em] uppercase text-[11px]">
                          Executing update process...
                        </span>
                      </div>
                    )}
                  </pre>
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto custom-scrollbar p-6 sm:p-8">
              {loading ? (
                <div className="flex flex-col items-center justify-center py-40 gap-5">
                  <div className="relative">
                    <div className="absolute inset-0 bg-primary/10 blur-3xl rounded-full animate-pulse" />
                    <LoaderCircle className="w-14 h-14 animate-spin text-primary/30 relative z-10" />
                  </div>
                  <span className="text-xs font-black uppercase tracking-[0.4em] text-muted-foreground/30">
                    Analyzing History
                  </span>
                </div>
              ) : listError && runs.length === 0 ? (
                <div
                  role="alert"
                  className="flex flex-col items-center justify-center py-40 px-10 text-center gap-4"
                >
                  <div className="w-20 h-20 rounded-[1.5rem] bg-destructive/10 border border-destructive/20 flex items-center justify-center">
                    <AlertCircle className="w-9 h-9 text-destructive" />
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-xl font-bold text-foreground tracking-tight">
                      Failed to Load History
                    </h3>
                    <p className="text-sm text-muted-foreground max-w-[360px] leading-[1.6]">
                      {listError}
                    </p>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={() => void loadRuns()}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </Button>
                </div>
              ) : runs.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-40 px-10 text-center animate-in fade-in zoom-in-95 duration-700">
                  <div className="w-28 h-28 rounded-[2rem] bg-white/5 flex items-center justify-center mb-8 relative group transition-all duration-500 hover:scale-110">
                    <div className="absolute inset-0 bg-primary/5 blur-3xl rounded-full transition-all group-hover:bg-primary/20" />
                    <History className="w-12 h-12 text-muted-foreground/20 relative z-10 transition-colors group-hover:text-primary/40" />
                  </div>
                  <h3 className="text-xl font-bold text-foreground tracking-tight">
                    No Records Found
                  </h3>
                  <p className="text-sm text-muted-foreground mt-3 max-w-[320px] leading-[1.6]">
                    Your update logs are empty. New installation artifacts will appear here after
                    successfull update runs.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4">
                  {(listError || detailsError) && (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/30 bg-warning/10 px-4 py-3 text-xs text-warning"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span className="truncate">{detailsError ?? listError}</span>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          if (detailsError && lastDetailRunIdRef.current) {
                            void loadDetails(lastDetailRunIdRef.current);
                          } else {
                            void loadRuns();
                          }
                        }}
                        className="shrink-0"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Retry
                      </Button>
                    </div>
                  )}
                  {runs.map((run, index) => (
                    <button
                      key={run.runId}
                      onClick={() => loadDetails(run.runId)}
                      style={{ animationDelay: `${index * 50}ms` }}
                      className="w-full flex flex-col items-stretch justify-between gap-4 p-5 sm:flex-row sm:items-center sm:px-8 sm:py-6 rounded-[2.5rem] bg-white/[0.03] hover:bg-white/[0.06] border border-white/5 hover:border-white/10 transition-all group relative overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-500 active:scale-[0.98]"
                    >
                      <div className="flex min-w-0 items-center gap-4 sm:gap-8 relative z-10">
                        <div
                          className={cn(
                            'w-14 h-14 rounded-[1.25rem] flex items-center justify-center shrink-0 border transition-all duration-500 group-hover:scale-110 group-hover:rotate-3 shadow-xl',
                            run.status === 'completed'
                              ? 'bg-success/10 border-success/20 shadow-success/10'
                              : run.status === 'running'
                                ? 'bg-warning/10 border-warning/20 shadow-warning/10'
                                : 'bg-destructive/10 border-destructive/20 shadow-destructive/10'
                          )}
                        >
                          <StatusIcon status={run.status} />
                        </div>
                        <div className="min-w-0 text-left">
                          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-4">
                            <span className="min-w-0 truncate text-lg font-bold text-foreground tracking-tight">
                              {getRunTitle(run)}
                            </span>
                            <Badge
                              variant="outline"
                              className="text-[10px] font-mono font-bold h-5 px-3 bg-black/40 border-white/5 text-muted-foreground/60 rounded-lg"
                            >
                              #{run.runId.slice(-8)}
                            </Badge>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mt-2.5 text-xs text-muted-foreground/60 font-semibold tracking-wide">
                            <div className="flex items-center gap-2">
                              <Clock className="w-4 h-4 opacity-40 text-primary" />
                              {formattedTimestamps.get(run.runId)?.date}
                              <span className="opacity-30">•</span>
                              {formattedTimestamps.get(run.runId)?.time}
                            </div>
                            {run.status === 'running' ? (
                              <div className="flex items-center gap-2 text-warning/80">
                                <LoaderCircle className="w-4 h-4 animate-spin" />
                                <span className="font-black uppercase text-[10px] tracking-[0.1em]">
                                  ELAPSED:{' '}
                                  {formatDuration(
                                    Math.round((now - new Date(run.startedAt).getTime()) / 1000)
                                  )}
                                </span>
                              </div>
                            ) : (
                              run.finishedAt && (
                                <div className="flex items-center gap-2 text-primary/70">
                                  <Clock className="w-4 h-4" />
                                  <span className="font-black uppercase text-[10px] tracking-[0.1em]">
                                    Duration:{' '}
                                    {formatDuration(
                                      Math.round(
                                        (new Date(run.finishedAt).getTime() -
                                          new Date(run.startedAt).getTime()) /
                                          1000
                                      )
                                    )}
                                  </span>
                                </div>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="self-end bg-primary/10 p-3 rounded-2xl opacity-0 group-hover:opacity-100 transition-all translate-x-4 group-hover:translate-x-0 relative z-10 shadow-2xl shadow-primary/30 border border-primary/20 sm:self-auto">
                        <ChevronRight className="w-6 h-6 text-primary" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {!selectedRun && !loading && runs.length > 0 && (
          <div className="p-6 border-t border-white/5 bg-white/5 flex justify-center shrink-0">
            <p className="text-[10px] font-black uppercase tracking-[0.4em] text-muted-foreground/20">
              Archived Installation Records ({runs.length})
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function StatusIcon({ status }: { status: UpdateRunStatus['status'] }) {
  switch (status) {
    case 'completed':
      return <CheckCircle2 className="w-5 h-5 text-success" />;
    case 'failed':
      return <XCircle className="w-5 h-5 text-destructive" />;
    case 'running':
      return <LoaderCircle className="w-5 h-5 text-warning animate-spin" />;
    default:
      return <AlertCircle className="w-5 h-5 text-muted-foreground" />;
  }
}

function getHistoryTitle(type?: Extract<UpdateRunType, 'servermon' | 'agent'>): string {
  if (type === 'servermon') return 'App Update History';
  if (type === 'agent') return 'Agent Update History';
  return 'Update History';
}

function getHistorySubtitle(type?: Extract<UpdateRunType, 'servermon' | 'agent'>): string {
  if (type === 'servermon') return 'ServerMon App Maintenance';
  if (type === 'agent') return 'ServerMon Agent Maintenance';
  return 'System Maintenance';
}

function getRunTitle(run: UpdateRunStatus): string {
  if (run.type === 'servermon') return 'ServerMon App Update';
  if (run.type === 'agent') return 'ServerMon Agent Update';
  if (run.type === 'packages') return 'System Package Update';
  if (run.type === 'combined') return 'Combined Maintenance';
  return 'System Update';
}
