'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  ExternalLink,
  History,
  MoreHorizontal,
  PanelRightOpen,
  Play,
  RefreshCcw,
  Square,
  Zap,
} from 'lucide-react';
import { OperationLogViewer } from '@/components/operations/OperationLogViewer';
import type { OperationStatus } from '@/components/operations/operation-status';
import { useOperationLogControls } from '@/components/operations/useOperationLogControls';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/Drawer';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { cn } from '@/lib/utils';
import { useRunnerMobile } from '../useRunnerMobile';
import type { AIRunnerRunDTO } from '../../types';
import type { HistoryDetailSection } from '../types';
import { formatDateTime, formatDuration, formatMemory, getRunStatusVariant } from '../utils';

function formatDetailedDateTime(iso?: string): string {
  return formatDateTime(iso, { includeSeconds: true });
}

function formatTimingDelay(from?: string, to?: string): string {
  if (!from || !to) return '—';
  const delaySeconds = Math.max(
    0,
    Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000)
  );
  return delaySeconds === 0 ? '0s' : formatDuration(delaySeconds);
}

function getDelaySeconds(from?: string, to?: string): number {
  if (!from || !to) return 0;
  return Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000));
}

function getScheduleDelayInsight(run: AIRunnerRunDTO): { title: string; body: string } | null {
  if (run.triggeredBy !== 'schedule' || !run.scheduledFor || !run.dispatchedAt) {
    return null;
  }

  const dispatchDelaySeconds = getDelaySeconds(run.queuedAt, run.dispatchedAt);
  if (dispatchDelaySeconds < 5 * 60) {
    return null;
  }

  const queueDelaySeconds = getDelaySeconds(run.scheduledFor, run.queuedAt);

  if (queueDelaySeconds <= 30) {
    return {
      title: 'Late dispatch usually means ServerMon was unavailable',
      body: `This run hit the queue on time, then waited ${formatDuration(dispatchDelaySeconds)} before dispatch. That usually means ServerMon or the AI Runner supervisor was offline, restarting, or not running as a boot-time service during that window.`,
    };
  }

  return {
    title: 'Late queueing usually means the scheduler was offline',
    body: `This run was queued ${formatDuration(queueDelaySeconds)} after its ideal start time. That usually means the AI Runner scheduler was unavailable until ServerMon came back online.`,
  };
}

function runOperationStatus(status: AIRunnerRunDTO['status']): OperationStatus {
  if (status === 'completed') return 'succeeded';
  if (status === 'skipped') return 'unchanged';
  if (status === 'queued') return 'queued';
  if (status === 'running' || status === 'retrying') return 'running';
  if (status === 'killed') return 'canceled';
  return 'failed';
}

export function RunDetailDrawer({
  run,
  historyDetailSection,
  onSectionChange,
  onClose,
  onRerun,
  onKill,
  rerunPending = false,
  killPending = false,
  onOpenPrompt,
  onOpenSchedule,
  getRunDisplayName,
  profileName,
  promptSourceName,
  scheduleName,
  outputLoading = false,
  outputError,
  onRetryOutput,
}: {
  run: AIRunnerRunDTO;
  historyDetailSection: HistoryDetailSection;
  onSectionChange: (section: HistoryDetailSection) => void;
  onClose: () => void;
  onRerun: () => void;
  onKill: () => void;
  rerunPending?: boolean;
  killPending?: boolean;
  onOpenPrompt: () => void;
  onOpenSchedule: () => void;
  getRunDisplayName: (run: AIRunnerRunDTO) => string;
  profileName: string;
  promptSourceName: string;
  scheduleName: string;
  outputLoading?: boolean;
  outputError?: string;
  onRetryOutput?: () => void;
}) {
  const outputControls = useOperationLogControls(run._id);
  const [frozenOutput, setFrozenOutput] = useState('');
  const [stream, setStream] = useState<'combined' | 'stdout' | 'stderr'>('combined');
  const [confirmStop, setConfirmStop] = useState(false);
  const mobile = useRunnerMobile();
  const detailSections = ['command', 'metadata', 'resources'] as const;
  const showingDetails = detailSections.some((section) => section === historyDetailSection);
  const outputOpen = historyDetailSection === 'output';

  const scheduleDelayInsight = getScheduleDelayInsight(run);
  const primaryTimestamp = run.startedAt ?? run.queuedAt;
  const primaryTimestampLabel = run.startedAt ? 'Started' : 'Queued';
  const timingRows = [
    ...(run.scheduleId || run.scheduledFor
      ? [
          {
            label: 'Ideal start time',
            value: formatDetailedDateTime(run.scheduledFor),
          },
          {
            label: 'Queue delay',
            value: formatTimingDelay(run.scheduledFor, run.queuedAt),
          },
        ]
      : []),
    {
      label: 'Queued at',
      value: formatDetailedDateTime(run.queuedAt),
    },
    {
      label: 'Dispatched at',
      value: formatDetailedDateTime(run.dispatchedAt),
    },
    {
      label: 'Dispatch delay',
      value: formatTimingDelay(run.queuedAt, run.dispatchedAt),
    },
    {
      label: 'Started at',
      value: formatDetailedDateTime(run.startedAt),
    },
    {
      label: 'Start delay',
      value: formatTimingDelay(run.queuedAt, run.startedAt),
    },
    {
      label: 'Finished',
      value: formatDetailedDateTime(run.finishedAt),
    },
    {
      label: 'Heartbeat',
      value: formatDetailedDateTime(run.heartbeatAt),
    },
    {
      label: 'Last output',
      value: formatDetailedDateTime(run.lastOutputAt),
    },
    {
      label: 'Last error',
      value: run.lastError || '—',
      className: 'whitespace-pre-wrap break-words',
    },
  ];

  const { rawOutput, stdout, stderr } = run;
  const outputText = useMemo(() => {
    if (stream === 'combined') {
      return rawOutput || [stdout, stderr].filter(Boolean).join('\n');
    }
    if (stream === 'stdout') {
      return stdout ?? '';
    }
    return stderr ?? '';
  }, [rawOutput, stderr, stdout, stream]);
  const outputStatus = runOperationStatus(run.status);
  const displayedOutput =
    !mobile && outputStatus === 'running' && !outputControls.follow ? frozenOutput : outputText;

  const setFollow = (follow: boolean) => {
    if (!follow) setFrozenOutput(outputText);
    outputControls.setFollow(follow);
  };

  const actions = (
    <div
      aria-label="Run detail actions"
      className={mobile ? 'grid gap-1' : 'flex flex-wrap justify-end gap-2'}
    >
      <Button
        variant="outline"
        className={mobile ? 'min-h-11 justify-start' : undefined}
        size="sm"
        onClick={onRerun}
        loading={rerunPending}
      >
        <Play className="w-4 h-4" />
        Rerun
      </Button>
      {(run.status === 'failed' || run.status === 'timeout') && (
        <Button
          variant="outline"
          className={mobile ? 'min-h-11 justify-start' : undefined}
          size="sm"
          onClick={onRerun}
          loading={rerunPending}
        >
          <RefreshCcw className="w-4 h-4" />
          Retry
        </Button>
      )}
      {run.status === 'running' && (
        <Button
          variant="destructive"
          size="sm"
          className={mobile ? 'min-h-11 justify-start' : undefined}
          onClick={mobile ? () => setConfirmStop(true) : onKill}
          loading={killPending}
        >
          <Square className="w-4 h-4" />
          {mobile ? 'Stop run' : 'Kill'}
        </Button>
      )}
      {run.promptId ? (
        <Button
          variant="outline"
          size="sm"
          className={mobile ? 'min-h-11 justify-start' : undefined}
          onClick={onOpenPrompt}
        >
          <ExternalLink className="w-4 h-4" />
          Open Prompt
        </Button>
      ) : null}
      {run.scheduleId ? (
        <Button
          variant="outline"
          size="sm"
          className={mobile ? 'min-h-11 justify-start' : undefined}
          onClick={onOpenSchedule}
        >
          <PanelRightOpen className="w-4 h-4" />
          Open Schedule
        </Button>
      ) : null}
    </div>
  );

  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={getRunDisplayName(run)}
      side="right"
      fillViewport={mobile}
      className={mobile ? undefined : 'w-[min(96vw,56rem)]'}
      bodyClassName="overflow-hidden! p-0!"
      headerClassName="gap-2 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 [&_h2]:wrap-anywhere lg:px-6"
      description={
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={getRunStatusVariant(run.status)}>{run.status}</Badge>
          <Badge variant="outline" className="max-lg:hidden">
            {run.triggeredBy}
          </Badge>
          {run.jobStatus ? (
            <Badge variant="outline" className="max-lg:hidden">
              job {run.jobStatus}
            </Badge>
          ) : null}
          <span className="truncate text-xs">
            {profileName} • {formatDetailedDateTime(primaryTimestamp)}
          </span>
        </div>
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        <div className="relative shrink-0 space-y-3 border-b border-border/60 px-3 py-2 lg:px-6 lg:py-3">
          {mobile ? (
            <div className="flex items-center gap-2">
              <nav
                aria-label="Run detail sections"
                className="grid min-w-0 flex-1 grid-cols-3 gap-0.5 rounded-xl bg-muted/50 p-0.5"
              >
                {(
                  [
                    ['output', 'Output'],
                    ['summary', 'Summary'],
                    ['command', 'Details'],
                  ] as const
                ).map(([section, label]) => {
                  const active =
                    historyDetailSection === section || (section === 'command' && showingDetails);
                  return (
                    <button
                      key={section}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => onSectionChange(section)}
                      className={cn(
                        'min-h-11 rounded-lg text-xs font-semibold focus-visible:outline-2 focus-visible:outline-ring',
                        active ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </nav>
              <details className="relative">
                <summary
                  aria-label="Run actions"
                  className="flex size-11 cursor-pointer list-none items-center justify-center rounded-xl border border-border focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <MoreHorizontal aria-hidden="true" className="size-5" />
                </summary>
                <div className="absolute right-0 z-20 mt-1 min-w-44 rounded-xl border border-border bg-popover p-2 shadow-lg">
                  {actions}
                </div>
              </details>
            </div>
          ) : (
            <div aria-label="Run detail sections" className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['summary', 'Summary'],
                  ['output', 'Output'],
                  ['command', 'Command'],
                  ['metadata', 'Metadata'],
                  ['resources', 'Resources'],
                ] as Array<[HistoryDetailSection, string]>
              ).map(([section, label]) => (
                <Button
                  key={section}
                  variant={historyDetailSection === section ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => onSectionChange(section)}
                >
                  {label}
                </Button>
              ))}
            </div>
          )}
          {!mobile && actions}
        </div>

        <div
          className={cn(
            'min-h-0 flex-1 overscroll-contain px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:px-6 lg:py-5',
            mobile && outputOpen ? 'flex flex-col gap-2 overflow-hidden' : 'overflow-y-auto'
          )}
        >
          {historyDetailSection === 'summary' && (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-xl border border-border/60 bg-secondary/15 px-4 py-3">
                  <p className="text-xs text-muted-foreground">{primaryTimestampLabel}</p>
                  <p className="mt-1 font-medium">{formatDetailedDateTime(primaryTimestamp)}</p>
                </div>
                <div className="rounded-xl border border-border/60 bg-secondary/15 px-4 py-3">
                  <p className="text-xs text-muted-foreground">Duration</p>
                  <p className="mt-1 font-medium">{formatDuration(run.durationSeconds)}</p>
                </div>
                <div className="rounded-xl border border-border/60 bg-secondary/15 px-4 py-3">
                  <p className="text-xs text-muted-foreground">Exit code</p>
                  <p className="mt-1 font-medium">
                    {run.exitCode === undefined ? '—' : run.exitCode}
                  </p>
                </div>
                <div className="rounded-xl border border-border/60 bg-secondary/15 px-4 py-3">
                  <p className="text-xs text-muted-foreground">Peak memory</p>
                  <p className="mt-1 font-medium">
                    {formatMemory(run.resourceUsage?.peakMemoryBytes)}
                  </p>
                </div>
              </div>

              <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
                <div className="rounded-xl border border-border/60 bg-background p-4">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Prompt</p>
                  <p className="mt-3 whitespace-pre-wrap text-sm leading-6">
                    {run.promptContent || 'No prompt content captured'}
                  </p>
                </div>
                <div className="space-y-4">
                  <div className="rounded-xl border border-border/60 bg-background p-4">
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Profile</p>
                    <p className="mt-2 font-medium">{profileName}</p>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-background p-4">
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">
                      Prompt source
                    </p>
                    <p className="mt-2 font-medium">{promptSourceName}</p>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-background p-4">
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">
                      Schedule
                    </p>
                    <p className="mt-2 font-medium">{scheduleName}</p>
                  </div>
                </div>
              </div>

              {scheduleDelayInsight ? (
                <div className="rounded-xl border border-warning/30 bg-warning/10 p-4">
                  <div className="flex gap-3">
                    <AlertTriangle className="mt-0.5 h-4 w-4 text-warning" />
                    <div>
                      <p className="text-sm font-medium">{scheduleDelayInsight.title}</p>
                      <p className="mt-1 text-sm leading-6 text-muted-foreground">
                        {scheduleDelayInsight.body}
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {outputOpen && (
            <>
              <div className="flex shrink-0 items-center justify-between gap-2">
                <select
                  aria-label="Output stream"
                  className="min-h-11 min-w-0 rounded-xl border border-border bg-background px-2 text-sm font-medium"
                  value={stream}
                  onChange={(event) => {
                    setStream(event.target.value as typeof stream);
                    outputControls.setFollow(true);
                  }}
                >
                  <option value="combined">Combined</option>
                  <option value="stdout">stdout</option>
                  <option value="stderr">stderr</option>
                </select>
                <span className="text-right text-xs text-muted-foreground">
                  {stream === 'combined' && !run.rawOutput && run.stdout && run.stderr
                    ? 'stdout then stderr'
                    : 'Captured output tail'}
                </span>
              </div>
              {outputError && (
                <div
                  role="status"
                  className="flex shrink-0 items-center justify-between gap-2 rounded-xl bg-warning/10 px-3 text-xs"
                >
                  <span>{outputError}</span>
                  <Button variant="ghost" className="min-h-11" onClick={onRetryOutput}>
                    Retry
                  </Button>
                </div>
              )}
              <OperationLogViewer
                key={stream}
                output={displayedOutput}
                status={outputStatus}
                label="AI run output"
                follow={outputControls.follow}
                onFollowChange={setFollow}
                autoscroll={outputControls.autoscroll}
                onAutoscrollChange={outputControls.setAutoscroll}
                wrap={outputControls.wrap}
                onWrapChange={outputControls.setWrap}
                emptyMessage={
                  outputLoading
                    ? 'Loading captured output…'
                    : ['queued', 'running', 'retrying'].includes(run.status)
                      ? 'Waiting for output…'
                      : 'No output was captured for this stream.'
                }
                downloadableFilename={`ai-run-${run._id}-${stream}.log`}
                maxHeightClassName={mobile ? 'max-h-none' : 'max-h-[520px]'}
                className={mobile ? 'flex-1' : 'mt-3'}
                compact={mobile}
              />
            </>
          )}

          {mobile && showingDetails && (
            <nav aria-label="Detail category" className="mb-3 grid grid-cols-3 gap-1">
              {detailSections.map((section) => (
                <Button
                  key={section}
                  variant={historyDetailSection === section ? 'secondary' : 'ghost'}
                  size="sm"
                  className="min-h-11 px-1 capitalize"
                  onClick={() => onSectionChange(section)}
                >
                  {section}
                </Button>
              ))}
            </nav>
          )}

          {historyDetailSection === 'command' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-border/60 bg-background p-4">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Command</p>
                <pre className="mt-3 whitespace-pre-wrap break-all text-xs leading-6 font-mono">
                  {run.command}
                </pre>
              </div>
              <div className="rounded-xl border border-border/60 bg-background p-4">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  {run.temporaryCopyEnabled ? 'Temporary Copy source' : 'Working directory'}
                </p>
                <pre className="mt-3 whitespace-pre-wrap break-all text-xs leading-6 font-mono">
                  {run.workingDirectory}
                </pre>
              </div>
            </div>
          )}

          {historyDetailSection === 'metadata' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-border/60 bg-background p-4 text-sm">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  Run metadata
                </p>
                <dl className="mt-3 space-y-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">Run id</dt>
                    <dd className="break-all font-mono text-xs">{run._id}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Job id</dt>
                    <dd className="break-all font-mono text-xs">{run.jobId || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Prompt id</dt>
                    <dd className="break-all font-mono text-xs">{run.promptId || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Schedule id</dt>
                    <dd className="break-all font-mono text-xs">{run.scheduleId || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">PID</dt>
                    <dd>{run.pid ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Artifact directory</dt>
                    <dd className="break-all font-mono text-xs">{run.artifactDir || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Recovery state</dt>
                    <dd>{run.recoveryState || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Recovery error</dt>
                    <dd className="break-words">{run.lastRecoveryError || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Attempts</dt>
                    <dd>
                      {run.attemptCount ?? 0}
                      {run.maxAttempts ? ` / ${run.maxAttempts}` : ''}
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="rounded-xl border border-border/60 bg-background p-4 text-sm">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  Timing and state
                </p>
                <dl className="mt-3 space-y-3">
                  {timingRows.map((row) => (
                    <div key={row.label}>
                      <dt className="text-xs text-muted-foreground">{row.label}</dt>
                      <dd className={row.className}>{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          )}

          {historyDetailSection === 'resources' && (
            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-xl border border-border/60 bg-background p-5">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Cpu className="w-4 h-4" />
                  <span className="text-xs uppercase tracking-wide">Peak CPU</span>
                </div>
                <p className="mt-4 text-2xl font-semibold">
                  {run.resourceUsage?.peakCpuPercent?.toFixed(1) ?? '—'}%
                </p>
              </div>
              <div className="rounded-xl border border-border/60 bg-background p-5">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <History className="w-4 h-4" />
                  <span className="text-xs uppercase tracking-wide">Peak memory</span>
                </div>
                <p className="mt-4 text-2xl font-semibold">
                  {formatMemory(run.resourceUsage?.peakMemoryBytes)}
                </p>
              </div>
              <div className="rounded-xl border border-border/60 bg-background p-5">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Zap className="w-4 h-4" />
                  <span className="text-xs uppercase tracking-wide">Peak memory %</span>
                </div>
                <p className="mt-4 text-2xl font-semibold">
                  {run.resourceUsage?.peakMemoryPercent?.toFixed(1) ?? '—'}%
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
      <ConfirmationModal
        isOpen={confirmStop}
        onConfirm={() => {
          setConfirmStop(false);
          onKill();
        }}
        onCancel={() => setConfirmStop(false)}
        title="Stop this run?"
        message="The running command will be terminated."
        confirmLabel="Stop run"
        cancelLabel="Keep running"
        variant="danger"
      />
    </Drawer>
  );
}
