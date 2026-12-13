'use client';

import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  History,
  Loader2,
  Package,
  Play,
  RefreshCcw,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { useToast } from '@/components/ui/toast';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { OperationLogDialog } from '@/components/operations/OperationLogDialog';
import { OperationLogViewer } from '@/components/operations/OperationLogViewer';
import { useOperationLogControls } from '@/components/operations/useOperationLogControls';
import type { OperationStatus } from '@/components/operations/operation-status';
import { AvailableUpdatesTable } from './AvailableUpdatesTable';
import { UpdateRunHistoryPanel, formatElapsed } from './UpdateRunHistoryPanel';
import { UpdateStatusGrid } from './UpdateStatusGrid';
import { cn } from '@/lib/utils';
import type { UpdateSnapshot } from '../types';
import type { UpdateRunStatus } from '@/types/updates';

type UpdatePhase = 'idle' | 'confirming' | 'running' | 'completed' | 'failed';
type UpdateRunType = 'packages';

const RUN_COPY: Record<
  UpdateRunType,
  { confirmTitle: string; confirmLabel: string; running: string; completed: string; failed: string }
> = {
  packages: {
    confirmTitle: 'Install System Updates',
    confirmLabel: 'Install Updates',
    running: 'Installing Updates...',
    completed: 'Updates Installed Successfully',
    failed: 'Update Failed',
  },
};

function updateRunOperationStatus(status: UpdateRunStatus['status']): OperationStatus {
  if (status === 'completed') return 'succeeded';
  if (status === 'skipped') return 'unchanged';
  if (status === 'unknown') return 'failed';
  return status;
}

export default function UpdatePage() {
  const [snapshot, setSnapshot] = useState<UpdateSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [snapshotError, setSnapshotError] = useState(false);
  const [statusError, setStatusError] = useState(false);
  const [checking, setChecking] = useState(false);
  const { toast } = useToast();

  // Update run state
  const [phase, setPhase] = useState<UpdatePhase>('idle');
  const [runType, setRunType] = useState<UpdateRunType>('packages');
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<UpdateRunStatus | null>(null);
  const [runHistory, setRunHistory] = useState<UpdateRunStatus[]>([]);
  const [historyStatus, setHistoryStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [showHistory, setShowHistory] = useState(false);
  const [selectedHistoryRun, setSelectedHistoryRun] = useState<UpdateRunStatus | null>(null);
  const [activeLogDialogOpen, setActiveLogDialogOpen] = useState(false);
  const [frozenActiveLog, setFrozenActiveLog] = useState('');
  const logControls = useOperationLogControls(activeRun?.runId);

  const loadSnapshot = useCallback(
    async (force: boolean = false) => {
      setChecking(true);
      try {
        const res = await fetch('/api/modules/updates', {
          method: force ? 'POST' : 'GET',
          body: force ? JSON.stringify({ force: true }) : undefined,
          headers: force ? { 'Content-Type': 'application/json' } : undefined,
        });
        const data = await res.json();
        if (
          !res.ok ||
          data?.error ||
          !Array.isArray(data?.updates) ||
          !Array.isArray(data.history) ||
          !data.counts
        )
          throw new Error(data?.error || 'Invalid update snapshot');
        setSnapshotError(false);
        setSnapshot(data);
      } catch (error) {
        setSnapshotError(true);
        const message = error instanceof Error ? error.message : 'Unknown error';
        toast({
          title: 'Failed to fetch updates',
          description: message,
          variant: 'destructive',
        });
      } finally {
        setLoading(false);
        setChecking(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  // Load run history
  const loadRunHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/modules/updates/run');
      if (!res.ok) throw new Error('History unavailable');
      const data = await res.json();
      if (!Array.isArray(data?.runs)) throw new Error('Invalid history');
      setRunHistory(data.runs);
      setHistoryStatus('ready');
    } catch {
      setHistoryStatus('error');
    }
  }, []);

  useEffect(() => {
    loadRunHistory();
  }, [loadRunHistory]);

  const historyMessage =
    historyStatus === 'error'
      ? 'Update history unavailable'
      : historyStatus === 'loading'
        ? 'Loading history…'
        : null;

  // Poll active run status
  useEffect(() => {
    if (!activeRunId || phase !== 'running') return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;

    const pollStatus = async () => {
      try {
        const res = await fetch(
          `/api/modules/updates/run?runId=${encodeURIComponent(activeRunId)}`,
          { signal }
        );
        if (!res.ok) throw new Error('Run status unavailable');
        const data: UpdateRunStatus = await res.json();
        if (signal.aborted) return;
        setStatusError(false);
        setActiveRun(data);
        if (data.status !== 'running') {
          setPhase(data.status === 'completed' ? 'completed' : 'failed');
          if (data.status === 'completed') void loadSnapshot(true);
          void loadRunHistory();
          return;
        }
      } catch {
        if (signal.aborted) return;
        setStatusError(true);
      }
      timer = setTimeout(pollStatus, 2000);
    };

    void pollStatus();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [activeRunId, phase, loadSnapshot, loadRunHistory]);

  const handleCheckUpdates = () => {
    void loadSnapshot(true);
  };

  const openConfirm = (type: UpdateRunType) => {
    setRunType(type);
    setPhase('confirming');
  };

  const handleTriggerUpdate = async () => {
    setActiveRun(null);
    setActiveRunId(null);
    setStatusError(false);
    setPhase('running');
    try {
      const res = await fetch('/api/modules/updates/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: runType }),
      });
      const data = await res.json();

      if (res.ok && data.success && data.runId) {
        setActiveRunId(data.runId);
        toast({
          title: 'Update started',
          description: 'Tracking progress in real-time...',
          variant: 'success',
        });
      } else {
        setPhase('failed');
        toast({
          title: 'Failed to start update',
          description: data.error || 'Unknown error',
          variant: 'destructive',
        });
      }
    } catch (error) {
      setPhase('failed');
      toast({
        title: 'Failed to start update',
        description: error instanceof Error ? error.message : 'Network error',
        variant: 'destructive',
      });
    }
  };

  const handleViewHistoryRun = async (runId: string) => {
    try {
      const res = await fetch(`/api/modules/updates/run?runId=${encodeURIComponent(runId)}`);
      if (!res.ok) throw new Error('Run not available');
      const data: UpdateRunStatus = await res.json();
      setSelectedHistoryRun(data);
    } catch {
      toast({ title: 'Could not load update logs', variant: 'destructive' });
    }
  };

  const handleDismissProgress = () => {
    setPhase('idle');
    setActiveRunId(null);
    setActiveRun(null);
  };

  const handleFollowChange = (follow: boolean) => {
    if (!follow) setFrozenActiveLog(activeRun?.logContent ?? '');
    logControls.setFollow(follow);
  };

  const historyData = useMemo(() => {
    if (!snapshot) return [];
    return [...snapshot.history].reverse().map((h) => ({
      timestamp: new Date(h.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' }),
      count: h.count,
      success: h.success ? 1 : 0,
    }));
  }, [snapshot]);

  const { aptUpdates, securityCount } = useMemo(() => {
    const aptUpdates = (snapshot?.updates ?? []).filter((update) => update.manager === 'apt');
    return {
      aptUpdates,
      securityCount: aptUpdates.filter((update) => update.category === 'security').length,
    };
  }, [snapshot]);

  if (loading && !snapshot) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4 animate-fade-in">
        <Spinner size="lg" />
        <p className="text-sm text-muted-foreground">Loading updates...</p>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <Card className="p-5 text-center space-y-3">
        <p role="alert">Updates unavailable</p>
        <Button onClick={handleCheckUpdates} disabled={checking}>
          {checking ? 'Checking...' : 'Retry'}
        </Button>
      </Card>
    );
  }
  const { counts, updates } = snapshot;
  const hasOtherManagers = aptUpdates.length !== updates.length;
  const actionLabel = hasOtherManagers ? 'Update APT packages' : 'Update All';
  const isRunning = phase === 'running';
  const currentRunCopy = RUN_COPY[runType];
  const displayedActiveLog =
    activeRun?.status === 'running' && !logControls.follow
      ? frozenActiveLog
      : (activeRun?.logContent ?? '');

  return (
    <div className="space-y-3 lg:space-y-6 container mx-auto lg:py-6 animate-in fade-in duration-500">
      {/* Confirmation Modal */}
      <ConfirmationModal
        isOpen={phase === 'confirming'}
        onConfirm={handleTriggerUpdate}
        onCancel={() => setPhase('idle')}
        title={currentRunCopy.confirmTitle}
        message={`APT will refresh package lists, upgrade eligible packages and remove unused dependencies. The last check found ${aptUpdates.length} APT update${aptUpdates.length === 1 ? '' : 's'}. Other package managers are excluded.`}
        description={
          securityCount
            ? `Includes ${securityCount} security update${securityCount === 1 ? '' : 's'} (recommended)`
            : undefined
        }
        confirmLabel={currentRunCopy.confirmLabel}
        cancelLabel="Cancel"
        variant="warning"
      />

      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:flex-wrap xl:items-center justify-between gap-3 bg-card/50 backdrop-blur-sm p-3 lg:p-6 rounded-2xl border border-border/50">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <div className="hidden lg:block p-2.5 bg-primary/10 rounded-xl">
              <Package className="w-6 h-6 text-primary" />
            </div>
            <div>
              <h1 className="text-lg lg:text-2xl font-bold tracking-tight">System Updates</h1>
              <div className="flex items-center flex-wrap gap-2 mt-1 wrap-anywhere">
                <Badge variant="secondary" className="bg-primary/5 text-primary border-primary/10">
                  {snapshot.osName} {snapshot.osVersion}
                </Badge>
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  Last checked: {new Date(snapshot.lastCheck).toLocaleString()}
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 sm:flex sm:flex-wrap sm:items-center lg:gap-3">
          <Button
            variant="ghost"
            size="sm"
            className="gap-2 h-11 lg:h-10 px-2 lg:px-3 rounded-xl text-muted-foreground hover:text-foreground"
            aria-expanded={showHistory}
            aria-controls="update-run-history"
            onClick={() => {
              setShowHistory(!showHistory);
              if (!showHistory) loadRunHistory();
            }}
          >
            <History className="w-4 h-4" />
            History
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-2 h-11 lg:h-10 px-2 lg:px-4 rounded-xl hover:bg-primary/5 hover:text-primary transition-all active:scale-95"
            onClick={handleCheckUpdates}
            disabled={checking || isRunning}
          >
            <RefreshCcw className={cn('w-4 h-4', checking && 'animate-spin')} />
            {checking ? 'Checking...' : 'Check for Updates'}
          </Button>
          {aptUpdates.length > 0 && (
            <Button
              size="sm"
              className="col-span-full gap-2 h-11 lg:h-10 px-5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg shadow-primary/25 transition-all active:scale-95"
              onClick={() => openConfirm('packages')}
              disabled={isRunning || checking || snapshotError}
            >
              {isRunning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Updating...
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  {actionLabel}
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {snapshotError && (
        <p role="alert" className="text-sm text-warning">
          Refresh failed. Showing the last check. Check again before installing.
        </p>
      )}
      {statusError && (
        <p role="status" className="text-sm text-warning">
          Run status unavailable. Retrying…
        </p>
      )}
      {/* Live Progress Panel */}
      {(phase === 'running' || phase === 'completed' || phase === 'failed') && activeRun && (
        <Card
          className={cn(
            'overflow-hidden border-2 animate-in slide-in-from-top-2 duration-500',
            phase === 'running'
              ? 'border-primary/30 shadow-lg shadow-primary/10'
              : phase === 'completed'
                ? 'border-success/30 shadow-lg shadow-success/10'
                : 'border-destructive/30 shadow-lg shadow-destructive/10'
          )}
        >
          <div
            className={cn(
              'px-3 lg:px-6 py-4 flex flex-wrap gap-2 items-center justify-between',
              phase === 'running'
                ? 'bg-primary/5'
                : phase === 'completed'
                  ? 'bg-success/5'
                  : 'bg-destructive/5'
            )}
          >
            <div className="flex items-center gap-3">
              {phase === 'running' && (
                <div className="relative">
                  <Loader2 className="w-5 h-5 text-primary animate-spin" />
                  <div className="absolute inset-0 bg-primary/20 blur-md rounded-full animate-pulse" />
                </div>
              )}
              {phase === 'completed' && <CheckCircle2 className="w-5 h-5 text-success" />}
              {phase === 'failed' && <XCircle className="w-5 h-5 text-destructive" />}
              <div>
                <h3 className="text-sm font-bold">
                  {phase === 'running'
                    ? currentRunCopy.running
                    : phase === 'completed'
                      ? currentRunCopy.completed
                      : activeRun.status === 'skipped'
                        ? 'Update skipped'
                        : activeRun.status === 'unknown'
                          ? 'Update status unknown'
                          : currentRunCopy.failed}
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {phase === 'running' ? (
                    <span className="flex items-center gap-1.5">
                      <span className="inline-block w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                      Running for {formatElapsed(activeRun.startedAt)}
                    </span>
                  ) : (
                    <span>
                      {activeRun.finishedAt &&
                        `Duration ${formatElapsed(activeRun.startedAt, activeRun.finishedAt)}`}
                      {activeRun.exitCode !== null && activeRun.exitCode !== 0 && (
                        <span className="ml-2 text-destructive">
                          (exit code {activeRun.exitCode})
                        </span>
                      )}
                    </span>
                  )}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {phase === 'running' && (
                <Badge className="bg-primary/20 text-primary border-primary/30 text-[10px] uppercase font-bold tracking-wider animate-pulse">
                  Live
                </Badge>
              )}
              {phase !== 'running' && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-11 lg:h-8 px-3 text-xs rounded-lg"
                  onClick={handleDismissProgress}
                >
                  Dismiss
                </Button>
              )}
            </div>
          </div>

          {/* Progress bar for running state */}
          {phase === 'running' && (
            <div className="h-1 bg-muted/30 overflow-hidden">
              <div className="h-full bg-primary rounded-full animate-progress-indeterminate" />
            </div>
          )}

          <div className="p-4">
            <OperationLogViewer
              output={displayedActiveLog}
              status={updateRunOperationStatus(activeRun.status)}
              label="System update output"
              follow={logControls.follow}
              onFollowChange={handleFollowChange}
              autoscroll={logControls.autoscroll}
              onAutoscrollChange={logControls.setAutoscroll}
              wrap={logControls.wrap}
              onWrapChange={logControls.setWrap}
              onRequestFullscreen={() => setActiveLogDialogOpen(true)}
              emptyMessage="Waiting for update output…"
              downloadableFilename={`system-update-${activeRun.runId}.log`}
              maxHeightClassName="max-h-80"
            />
          </div>
        </Card>
      )}

      {/* Run History Panel */}
      {showHistory && (
        <UpdateRunHistoryPanel
          runHistory={runHistory}
          message={historyMessage}
          selectedRunId={selectedHistoryRun?.runId}
          onViewRun={handleViewHistoryRun}
        />
      )}

      {/* Status Grid */}
      <UpdateStatusGrid
        counts={counts}
        pendingRestart={snapshot.pendingRestart}
        restartRequiredBy={snapshot.restartRequiredBy}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Available Updates Table */}
        <AvailableUpdatesTable
          updates={updates}
          actionLabel={aptUpdates.length ? actionLabel : undefined}
          hasOtherManagers={hasOtherManagers}
          disabled={checking || snapshotError}
          isRunning={isRunning}
          onUpdateAll={() => openConfirm('packages')}
        />

        <div className="space-y-6">
          {/* Update History Chart */}
          <Card className="bg-card/30 backdrop-blur-md border border-border/50">
            <CardHeader className="px-6 py-4">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-primary" />
                <CardTitle className="text-base font-bold">Update Trends</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="px-2 pb-4">
              <div className="h-[180px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={historyData}>
                    <defs>
                      <linearGradient id="installedGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="var(--primary)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="rgba(255,255,255,0.05)"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="timestamp"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 10, fill: 'gray' }}
                    />
                    <YAxis hide />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'hsl(var(--card))',
                        borderRadius: '12px',
                        border: '1px solid hsl(var(--border))',
                      }}
                      itemStyle={{ fontSize: '10px' }}
                    />
                    <Area
                      type="monotone"
                      dataKey="count"
                      stroke="var(--primary)"
                      fillOpacity={1}
                      fill="url(#installedGradient)"
                      name="Packages Updated"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {/* Recent Runs Quick View */}
          <Card className="bg-card/30 backdrop-blur-md border border-border/50">
            <CardHeader className="px-6 py-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Play className="w-4 h-4 text-primary" />
                  <CardTitle className="text-base font-bold">Recent Runs</CardTitle>
                </div>
                {runHistory.length > 0 && (
                  <button
                    className="max-lg:min-h-11 text-[10px] uppercase font-bold tracking-wider text-primary hover:text-primary/80 transition-colors cursor-pointer"
                    onClick={() => {
                      setShowHistory(true);
                      void loadRunHistory();
                      requestAnimationFrame(() =>
                        document
                          .getElementById('update-run-history')
                          ?.scrollIntoView({ block: 'start' })
                      );
                    }}
                  >
                    View All
                  </button>
                )}
              </div>
            </CardHeader>
            <CardContent className="px-6 pb-4">
              {runHistory.length === 0 ? (
                <div className="text-center py-6">
                  <Terminal className="w-6 h-6 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-xs text-muted-foreground">{historyMessage ?? 'No runs yet'}</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {runHistory.slice(0, 5).map((run) => (
                    <button
                      key={run.runId}
                      className="w-full min-h-11 flex items-center gap-3 p-2.5 rounded-xl hover:bg-muted/30 transition-all text-left cursor-pointer"
                      onClick={() => {
                        void handleViewHistoryRun(run.runId);
                      }}
                    >
                      {run.status === 'completed' && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
                      )}
                      {run.status === 'failed' && (
                        <XCircle className="w-3.5 h-3.5 text-destructive shrink-0" />
                      )}
                      {run.status === 'running' && (
                        <Loader2 className="w-3.5 h-3.5 text-primary animate-spin shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium truncate">
                          {new Date(run.startedAt).toLocaleDateString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'text-[9px] font-bold uppercase tracking-wider',
                          run.status === 'completed'
                            ? 'text-success'
                            : run.status === 'failed'
                              ? 'text-destructive'
                              : 'text-primary'
                        )}
                      >
                        {run.status === 'running'
                          ? formatElapsed(run.startedAt)
                          : formatElapsed(run.startedAt, run.finishedAt)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {activeRun && (
        <OperationLogDialog
          open={activeLogDialogOpen}
          onOpenChange={setActiveLogDialogOpen}
          title="System update logs"
          target={`PID ${activeRun.pid}`}
          operationId={activeRun.runId}
          startedAt={activeRun.startedAt}
          status={updateRunOperationStatus(activeRun.status)}
          output={displayedActiveLog}
          follow={logControls.follow}
          onFollowChange={handleFollowChange}
          autoscroll={logControls.autoscroll}
          onAutoscrollChange={logControls.setAutoscroll}
          wrap={logControls.wrap}
          onWrapChange={logControls.setWrap}
          emptyMessage="Waiting for update output…"
          downloadableFilename={`system-update-${activeRun.runId}.log`}
        />
      )}

      {selectedHistoryRun && (
        <OperationLogDialog
          open
          onOpenChange={(open) => !open && setSelectedHistoryRun(null)}
          title="System update logs"
          target={`PID ${selectedHistoryRun.pid}`}
          operationId={selectedHistoryRun.runId}
          startedAt={selectedHistoryRun.startedAt}
          status={updateRunOperationStatus(selectedHistoryRun.status)}
          output={selectedHistoryRun.logContent ?? ''}
          emptyMessage="No output was captured for this update run."
          downloadableFilename={`system-update-${selectedHistoryRun.runId}.log`}
        />
      )}
    </div>
  );
}
