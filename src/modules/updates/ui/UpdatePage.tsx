'use client';

import { useEffect, useState, useMemo, useCallback } from 'react';
import { Download, Loader2, RefreshCcw } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useToast } from '@/components/ui/toast';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { OperationLogDialog } from '@/components/operations/OperationLogDialog';
import { useOperationLogControls } from '@/components/operations/useOperationLogControls';
import { AvailableUpdatesTable } from './AvailableUpdatesTable';
import { UpdateProgressPanel, updateRunOperationStatus } from './UpdateProgressPanel';
import { UpdateRunHistoryPanel } from './UpdateRunHistoryPanel';
import { UpdateStatusGrid } from './UpdateStatusGrid';
import { UpdateTrendsChart } from './UpdateTrendsChart';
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
  const { updates } = snapshot;
  const hasOtherManagers = aptUpdates.length !== updates.length;
  const actionLabel = hasOtherManagers ? 'Update APT packages' : 'Update All';
  const isRunning = phase === 'running';
  const currentRunCopy = RUN_COPY[runType];
  const displayedActiveLog =
    activeRun?.status === 'running' && !logControls.follow
      ? frozenActiveLog
      : (activeRun?.logContent ?? '');

  return (
    <div className="@container min-w-0 space-y-4">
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

      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight wrap-anywhere">
            {snapshot.osName} {snapshot.osVersion}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Last checked {new Date(snapshot.lastCheck).toLocaleString()}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 @max-[36rem]:w-full">
          <Button
            variant="outline"
            size="sm"
            className="h-11 gap-2 @max-[36rem]:flex-1"
            onClick={handleCheckUpdates}
            disabled={checking || isRunning}
          >
            <RefreshCcw className={cn('w-4 h-4', checking && 'animate-spin')} />
            {checking ? 'Checking...' : 'Check for Updates'}
          </Button>
          {aptUpdates.length > 0 && (
            <Button
              size="sm"
              className="h-11 gap-2 @max-[36rem]:flex-1"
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
      </header>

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
        <UpdateProgressPanel
          phase={phase}
          activeRun={activeRun}
          copy={currentRunCopy}
          displayedLog={displayedActiveLog}
          follow={logControls.follow}
          onFollowChange={handleFollowChange}
          autoscroll={logControls.autoscroll}
          onAutoscrollChange={logControls.setAutoscroll}
          wrap={logControls.wrap}
          onWrapChange={logControls.setWrap}
          onOpenFullscreen={() => setActiveLogDialogOpen(true)}
          onDismiss={handleDismissProgress}
        />
      )}

      <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-card text-card-foreground">
        <UpdateStatusGrid snapshot={snapshot} stale={snapshotError} />
        {updates.length > 0 && (
          <AvailableUpdatesTable updates={updates} hasOtherManagers={hasOtherManagers} />
        )}
      </section>

      <UpdateRunHistoryPanel
        runHistory={runHistory}
        message={historyMessage}
        expanded={showHistory}
        onToggle={() => {
          if (!showHistory) void loadRunHistory();
          setShowHistory(!showHistory);
        }}
        onViewRun={handleViewHistoryRun}
      />

      <UpdateTrendsChart historyData={historyData} />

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
