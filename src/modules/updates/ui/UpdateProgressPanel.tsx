'use client';

import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { OperationLogViewer } from '@/components/operations/OperationLogViewer';
import type { OperationStatus } from '@/components/operations/operation-status';
import { cn } from '@/lib/utils';
import type { UpdateRunStatus } from '@/types/updates';
import { formatElapsed } from './UpdateRunHistoryPanel';

export function updateRunOperationStatus(status: UpdateRunStatus['status']): OperationStatus {
  if (status === 'completed') return 'succeeded';
  if (status === 'skipped') return 'unchanged';
  if (status === 'unknown') return 'failed';
  return status;
}

export interface UpdateProgressPanelProps {
  phase: 'running' | 'completed' | 'failed';
  activeRun: UpdateRunStatus;
  copy: {
    running: string;
    completed: string;
    failed: string;
  };
  displayedLog: string;
  follow: boolean;
  onFollowChange: (follow: boolean) => void;
  autoscroll: boolean;
  onAutoscrollChange: (autoscroll: boolean) => void;
  wrap: boolean;
  onWrapChange: (wrap: boolean) => void;
  onOpenFullscreen: () => void;
  onDismiss: () => void;
}

export function UpdateProgressPanel({
  phase,
  activeRun,
  copy,
  displayedLog,
  follow,
  onFollowChange,
  autoscroll,
  onAutoscrollChange,
  wrap,
  onWrapChange,
  onOpenFullscreen,
  onDismiss,
}: UpdateProgressPanelProps) {
  const statusHeading =
    phase === 'running'
      ? copy.running
      : phase === 'completed'
        ? copy.completed
        : activeRun.status === 'skipped'
          ? 'Update skipped'
          : activeRun.status === 'unknown'
            ? 'Update status unknown'
            : copy.failed;

  return (
    <Card
      role="region"
      aria-label={statusHeading}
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
            <div className="relative" aria-hidden="true">
              <Loader2 className="w-5 h-5 text-primary animate-spin" />
              <div className="absolute inset-0 bg-primary/20 blur-md rounded-full animate-pulse" />
            </div>
          )}
          {phase === 'completed' && (
            <CheckCircle2 className="w-5 h-5 text-success" aria-hidden="true" />
          )}
          {phase === 'failed' && (
            <XCircle className="w-5 h-5 text-destructive" aria-hidden="true" />
          )}
          <div>
            <h3
              role={phase === 'failed' ? 'alert' : 'status'}
              aria-atomic="true"
              className="text-sm font-bold"
            >
              {statusHeading}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {phase === 'running' ? (
                <span className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block w-1.5 h-1.5 rounded-full bg-primary animate-pulse"
                  />
                  Running for {formatElapsed(activeRun.startedAt)}
                </span>
              ) : (
                <span>
                  {activeRun.finishedAt &&
                    `Duration ${formatElapsed(activeRun.startedAt, activeRun.finishedAt)}`}
                  {activeRun.exitCode !== null && activeRun.exitCode !== 0 && (
                    <span className="ml-2 text-destructive">(exit code {activeRun.exitCode})</span>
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
              onClick={onDismiss}
            >
              Dismiss
            </Button>
          )}
        </div>
      </div>

      {/* Progress bar for running state */}
      {phase === 'running' && (
        <div
          role="progressbar"
          aria-label={copy.running}
          className="h-1 bg-muted/30 overflow-hidden"
        >
          <div className="h-full bg-primary rounded-full animate-progress-indeterminate" />
        </div>
      )}

      <div className="p-4">
        <OperationLogViewer
          output={displayedLog}
          status={updateRunOperationStatus(activeRun.status)}
          label="System update output"
          follow={follow}
          onFollowChange={onFollowChange}
          autoscroll={autoscroll}
          onAutoscrollChange={onAutoscrollChange}
          wrap={wrap}
          onWrapChange={onWrapChange}
          onRequestFullscreen={onOpenFullscreen}
          emptyMessage="Waiting for update output…"
          downloadableFilename={`system-update-${activeRun.runId}.log`}
          maxHeightClassName="max-h-80"
        />
      </div>
    </Card>
  );
}
