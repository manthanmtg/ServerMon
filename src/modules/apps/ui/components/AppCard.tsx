'use client';

import {
  ChevronRight,
  CircleAlert,
  Ellipsis,
  ExternalLink,
  Folder,
  GitBranch,
  History,
  Play,
  RefreshCw,
  Settings2,
  Terminal,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';
import { isCurrentDomain } from '../../routing';
import type { AppsAutomationHealth, ManagedAppDTO } from '../../types';
import {
  formatAppBytes,
  formatAppRelativeTime,
  getAppMonogram,
  getAppPublicUrl,
} from '../appPresentation';
import type { AppWorkspaceTab } from './AppWorkspace';
import type { AppsCollectionView } from './AppsCollectionToolbar';

export interface AppCardProps {
  app: ManagedAppDTO;
  view: AppsCollectionView;
  snapshotUnavailable: boolean;
  automationHealth?: AppsAutomationHealth;
  busy: boolean;
  deploying: boolean;
  updating: boolean;
  snapshotReceivedAt: Date;
  onOpenWorkspace: (tab: AppWorkspaceTab, trigger: HTMLButtonElement | null) => void;
  onDeploy: () => void;
  onUpdate: () => void;
}

function appStatus(app: ManagedAppDTO, snapshotUnavailable: boolean) {
  if (snapshotUnavailable)
    return { label: `Last known: ${app.status}`, variant: 'warning' as const };
  if (app.status === 'running') return { label: 'Running', variant: 'success' as const };
  if (app.status === 'failed') return { label: 'Failed', variant: 'destructive' as const };
  if (app.status === 'deploying') return { label: 'Deploying', variant: 'warning' as const };
  return { label: app.status, variant: 'secondary' as const };
}

function UpdateCountdown({ deadline, retry }: { deadline: number; retry: boolean }) {
  const [seconds, setSeconds] = useState(() => Math.ceil((deadline - Date.now()) / 1000));

  useEffect(() => {
    function tick() {
      const remaining = deadline - Date.now();
      setSeconds(Math.ceil(remaining / 1000));
      if (remaining > 0) timer = window.setTimeout(tick, remaining % 1000 || 1000);
    }
    const delay = deadline - Date.now();
    let timer = window.setTimeout(tick, delay > 0 ? delay % 1000 || 1000 : 0);
    return () => window.clearTimeout(timer);
  }, [deadline]);

  if (seconds <= 0) return retry ? 'Auto-update: Retry due now' : 'Auto-update: Due now';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  const duration = hours
    ? `${hours}h ${pad(minutes)}m ${pad(seconds % 60)}s`
    : minutes
      ? `${minutes}m ${pad(seconds % 60)}s`
      : `${seconds}s`;
  return `Auto-update: ${retry ? 'Retry' : 'Next update'} in ${duration}`;
}

function automationLabel(
  app: ManagedAppDTO,
  health: AppsAutomationHealth | undefined,
  stale: boolean,
  serverOffsetMs: number
) {
  if (!app.git) return null;
  if (stale) return 'Updates: status unavailable';
  const state = app.git.autoUpdate;
  if (!state.enabled)
    return state.pauseReason === 'rollback' ? 'Updates paused after rollback' : 'Updates disabled';
  if (health?.worker.status && health.worker.status !== 'healthy')
    return 'Updates blocked: worker unavailable';
  if (state.blockReason === 'worker_unavailable' || state.blockReason === 'scheduler_stale')
    return 'Updates blocked';
  if (state.operationStatus === 'queued') return 'Auto-update queued';
  if (state.operationStatus === 'running') return 'Auto-update in progress';
  if (state.operationStatus === 'cancel_requested') return 'Auto-update cancelling';
  if (
    state.blockReason === 'operation_active' ||
    (health && !['healthy', 'starting'].includes(health.scheduler.status))
  )
    return 'Updates blocked';
  const due = Date.parse(state.retryAt ?? state.nextRunAt ?? '');
  if (state.lastStatus === 'failed' && (!state.retryAt || !Number.isFinite(due)))
    return 'Latest auto-update failed';
  if (!Number.isFinite(due)) return `Auto-update · every ${state.intervalMinutes} min`;
  const deadline = due - serverOffsetMs;
  return <UpdateCountdown key={deadline} deadline={deadline} retry={Boolean(state.retryAt)} />;
}

export function AppCard({
  app,
  view,
  snapshotUnavailable,
  automationHealth,
  busy,
  deploying,
  updating,
  snapshotReceivedAt,
  onOpenWorkspace,
  onDeploy,
  onUpdate,
}: AppCardProps) {
  const [actionsOpen, setActionsOpen] = useState(false);
  const list = view === 'list';
  const actionsButtonRef = useRef<HTMLButtonElement>(null);
  const status = appStatus(app, snapshotUnavailable);
  const now = automationHealth ? new Date(automationHealth.serverTime) : snapshotReceivedAt;
  const serverOffsetMs = now.getTime() - snapshotReceivedAt.getTime();
  const activeOperation = app.operations.find((operation) => operation.status === 'running');
  const deployedAt =
    app.lastDeployedAt ??
    app.releases.find((release) => release.id === app.currentReleaseId)?.activatedAt;
  const version = app.git?.deployedSha?.slice(0, 7) ?? app.currentReleaseId;

  function openFromActions(tab: AppWorkspaceTab) {
    setActionsOpen(false);
    onOpenWorkspace(tab, actionsButtonRef.current);
  }

  const primaryActions = (
    <>
      <a
        href={getAppPublicUrl(app)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center justify-center gap-2 max-[360px]:gap-1 max-[360px]:text-xs rounded-lg border border-border px-2 text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring sm:px-4"
      >
        Open app <ExternalLink className="size-4" aria-hidden="true" />
      </a>
      <Button
        type="button"
        size="lg"
        loading={deploying}
        disabled={busy}
        className="whitespace-nowrap px-2! max-[360px]:gap-1 max-[360px]:px-1! max-[360px]:text-xs"
        onClick={() => {
          setActionsOpen(false);
          onDeploy();
        }}
      >
        {!deploying && <Play className="size-4" aria-hidden="true" />}
        {deploying ? 'Deploying…' : 'Deploy'}
      </Button>
    </>
  );

  return (
    <Card className="min-w-0 transition-colors hover:border-primary/40">
      <div
        className={cn(
          'grid h-full items-center gap-3 p-3 sm:p-4',
          list
            ? 'grid-cols-[minmax(0,1fr)_auto] xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_auto]'
            : 'grid-cols-1 grid-rows-[auto_1fr_auto]'
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <h3 aria-label={app.name} className="min-w-0 flex-1">
            <button
              type="button"
              className="group flex min-h-11 w-full items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-ring"
              aria-label={`Open ${app.name} workspace`}
              onClick={(event) => onOpenWorkspace('overview', event.currentTarget)}
            >
              <span
                className={cn(
                  'flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-sm font-semibold text-primary',
                  list && 'max-sm:hidden'
                )}
                aria-hidden="true"
              >
                {getAppMonogram(app)}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1 font-semibold group-hover:text-primary max-[360px]:text-sm">
                  <span className="line-clamp-2 wrap-anywhere">{app.name}</span>
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground max-[360px]:hidden"
                    aria-hidden="true"
                  />
                </span>
                <span className="block truncate text-xs text-muted-foreground">{app.domain}</span>
              </span>
            </button>
          </h3>
          <div className="flex max-w-[42%] flex-col items-end gap-1 text-right">
            <Badge variant={status.variant} className="capitalize">
              {status.label}
            </Badge>
            {isCurrentDomain(app.domain) && (
              <Badge variant="outline">{app.visibility === 'public' ? 'Public' : 'Private'}</Badge>
            )}
          </div>
        </div>

        <div
          className={cn(
            'min-w-0 space-y-2 self-start text-xs text-muted-foreground',
            list && 'max-xl:hidden xl:self-center'
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-1.5">
              {app.sourceType === 'git' ? (
                <GitBranch className="size-4 shrink-0" aria-hidden="true" />
              ) : (
                <Folder className="size-4 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">
                {app.sourceType === 'git' ? (app.git?.branch ?? 'Unknown branch') : 'Local source'}
              </span>
            </span>
            {version && <code className="max-w-[55%] truncate text-foreground">{version}</code>}
          </div>
          <div className="flex flex-wrap justify-between gap-x-2 gap-y-1">
            <span>
              {deployedAt
                ? `Deployed ${formatAppRelativeTime(deployedAt, now)}`
                : version
                  ? 'Deployment time unknown'
                  : 'Not deployed'}
            </span>
            {app.runtime?.available && (
              <span className="tabular-nums">
                CPU{' '}
                {app.runtime.cpuPercent === undefined || !Number.isFinite(app.runtime.cpuPercent)
                  ? '—'
                  : `${app.runtime.cpuPercent.toFixed(1)}%`}{' '}
                · {formatAppBytes(app.runtime.memoryBytes)}
              </span>
            )}
          </div>
          {app.git && (
            <p className="tabular-nums">
              {automationLabel(app, automationHealth, snapshotUnavailable, serverOffsetMs)}
            </p>
          )}
        </div>

        <div
          className={cn(
            'items-center gap-2',
            list
              ? 'flex'
              : 'order-last grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] border-t border-border pt-3'
          )}
        >
          {list ? <div className="hidden gap-2 sm:flex">{primaryActions}</div> : primaryActions}
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-11! w-11! border border-border"
            ref={actionsButtonRef}
            aria-label={`Actions for ${app.name}`}
            aria-haspopup="dialog"
            aria-expanded={actionsOpen}
            onClick={() => setActionsOpen(true)}
          >
            <Ellipsis className="size-5" />
          </Button>
        </div>
        {(activeOperation || busy) && (
          <button
            type="button"
            className="col-span-full flex min-h-11 items-center gap-2 rounded-lg bg-warning/10 px-3 text-left text-xs font-medium text-warning hover:underline"
            onClick={(event) => onOpenWorkspace('deployments', event.currentTarget)}
          >
            <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
            {activeOperation
              ? snapshotUnavailable
                ? `Last observed: ${activeOperation.step}`
                : activeOperation.step
              : 'Operation queued'}
          </button>
        )}
      </div>
      {actionsOpen && (
        <Dialog
          open
          onOpenChange={setActionsOpen}
          title={
            <>
              <span className="sr-only">Actions for </span>
              {app.name}
            </>
          }
          closeLabel="Close app actions"
          size="sm"
          className="max-sm:items-end"
          headerClassName="items-center! py-2! [&_h2]:line-clamp-2 [&_h2]:wrap-anywhere"
          bodyClassName="space-y-2 overscroll-contain p-3!"
        >
          {list && <div className="grid grid-cols-2 gap-2 sm:hidden">{primaryActions}</div>}
          {app.sourceType === 'git' && (
            <Button
              type="button"
              variant="outline"
              className="h-11! w-full justify-start!"
              disabled={busy}
              loading={updating}
              onClick={() => {
                setActionsOpen(false);
                onUpdate();
              }}
            >
              <RefreshCw className="size-4" />
              Check & deploy
            </Button>
          )}
          {(
            [
              ['deployments', 'Deployment history', History],
              ['logs', 'Runtime logs', Terminal],
              ['settings', 'Settings', Settings2],
            ] as const
          ).map(([tab, label, Icon]) => (
            <Button
              key={tab}
              type="button"
              variant="ghost"
              className="h-11! w-full justify-start!"
              onClick={() => openFromActions(tab)}
            >
              <Icon aria-hidden="true" className="size-4" />
              {label}
              <ChevronRight aria-hidden="true" className="ml-auto size-4 text-muted-foreground" />
            </Button>
          ))}
        </Dialog>
      )}
    </Card>
  );
}
