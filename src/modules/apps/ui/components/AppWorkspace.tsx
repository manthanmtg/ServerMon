'use client';

import { useId, useState, type ReactNode } from 'react';
import {
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  LayoutDashboard,
  Pencil,
  Rocket,
  Settings2,
  Terminal,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/Drawer';
import type { AppOperation, AppsAutomationHealth, ManagedAppDTO } from '../../types';
import { isCurrentDomain } from '../../routing';
import { formatAppBytes, getAppPublicUrl, isWorkerQueueOperation } from '../appPresentation';
import { AppsDeploymentHistory } from './AppsDeploymentHistory';
import { AutoUpdateStatus } from './AutoUpdateStatus';

export type AppWorkspaceTab = 'overview' | 'deployments' | 'logs' | 'settings';

interface AppWorkspaceProps {
  app: ManagedAppDTO;
  tab: AppWorkspaceTab;
  onTabChange: (tab: AppWorkspaceTab) => void;
  snapshotUnavailable: boolean;
  automationHealth?: AppsAutomationHealth;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onOpenRuntimeLogs: () => void;
  rollbackReleaseId?: string;
  rollbackDisabled?: boolean;
  rollbackError?: string;
  onRollback: (releaseId: string) => void;
  deploymentLogs?: ReactNode;
  onOpenDeploymentLogs?: (operation: AppOperation) => void;
  onOpenOperationLogs?: (operationId: string) => void;
}

const tabs: Array<{ id: AppWorkspaceTab; label: string; icon: LucideIcon }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'deployments', label: 'Deployments', icon: Rocket },
  { id: 'logs', label: 'Logs', icon: Terminal },
  { id: 'settings', label: 'Settings', icon: Settings2 },
];

export function readWorkspaceLocation() {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  const tab = tabs.find(({ id }) => id === params.get('tab')) ?? tabs[0];
  return { appId: params.get('app'), tab: tab.id };
}

const panelClasses =
  'space-y-4 max-lg:min-h-0 max-lg:flex-1 max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:wrap-anywhere max-lg:bg-background max-lg:p-4';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function formatUptime(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function AppWorkspace({
  app,
  tab,
  onTabChange,
  snapshotUnavailable,
  automationHealth,
  onClose,
  onEdit,
  onDelete,
  onOpenRuntimeLogs,
  rollbackReleaseId,
  rollbackDisabled = false,
  rollbackError,
  onRollback,
  deploymentLogs,
  onOpenDeploymentLogs,
  onOpenOperationLogs,
}: AppWorkspaceProps) {
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
  const tabsId = useId();
  const runningOperations = app.operations
    .filter((operation) => operation.status === 'running')
    .reverse();
  const activeOperation =
    runningOperations.find((operation) => !isWorkerQueueOperation(operation)) ??
    runningOperations[0];

  function selectTab(next: AppWorkspaceTab) {
    if (next !== tab) {
      if (tab === 'settings') setRevealed(new Set());
      onTabChange(next);
    }
    document.getElementById(`${tabsId}-${next}-tab`)?.focus({ preventScroll: true });
  }

  return (
    <Drawer
      mobileBack
      open
      onOpenChange={(open) => !open && onClose()}
      title={app.name}
      description={
        <span className="flex items-center gap-2 max-lg:justify-between">
          <a
            href={getAppPublicUrl(app)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-primary hover:underline max-lg:min-w-0 max-lg:min-h-11 max-lg:text-muted-foreground"
          >
            <span className="max-lg:truncate">{app.domain}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </a>
          {snapshotUnavailable ? (
            <Badge variant="warning" className="shrink-0">
              Last known snapshot
            </Badge>
          ) : (
            <Badge
              className="shrink-0 capitalize lg:hidden"
              variant={
                app.status === 'running'
                  ? 'success'
                  : app.status === 'failed'
                    ? 'destructive'
                    : 'secondary'
              }
            >
              {app.status}
            </Badge>
          )}
        </span>
      }
      className="max-lg:absolute! max-lg:inset-0 max-lg:w-screen! max-lg:max-w-none! max-lg:border-0 max-lg:pl-[env(safe-area-inset-left)] max-lg:pr-[env(safe-area-inset-right)] lg:[&]:w-[min(92vw,64rem)]"
      headerClassName="max-lg:justify-start max-lg:gap-2 max-lg:px-3! max-lg:pt-[max(0.75rem,env(safe-area-inset-top))] max-lg:pb-0 max-lg:[&>div]:flex-1 max-lg:[&_h2]:truncate max-lg:[&_h2+div]:-mt-2"
      bodyClassName="max-lg:overflow-hidden max-lg:p-0!"
    >
      <div className="max-lg:flex max-lg:h-full max-lg:flex-col lg:space-y-5">
        <div
          role="tablist"
          aria-label={`${app.name} workspace`}
          className="grid shrink-0 grid-cols-[1fr_1.3fr_0.75fr_1fr] border-t border-border bg-card px-1 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] max-lg:order-last sm:grid-cols-4 lg:flex lg:overflow-x-auto lg:rounded-xl lg:border lg:bg-muted/20 lg:p-1"
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const currentIndex = tabs.findIndex((entry) => entry.id === tab);
            const nextIndex =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? tabs.length - 1
                  : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) %
                    tabs.length;
            selectTab(tabs[nextIndex].id);
          }}
        >
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              id={`${tabsId}-${id}-tab`}
              role="tab"
              type="button"
              aria-selected={tab === id}
              tabIndex={tab === id ? 0 : -1}
              aria-controls={`${tabsId}-${id}-panel`}
              className={cn(
                'flex min-h-14 min-w-11 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-medium motion-safe:transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-muted lg:min-h-11 lg:flex-none lg:px-3 lg:text-sm',
                tab === id
                  ? 'text-foreground max-lg:font-semibold lg:bg-card lg:shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              onClick={() => selectTab(id)}
            >
              <span
                className={cn(
                  'rounded-full px-4 py-1 motion-safe:transition-colors lg:hidden',
                  tab === id && 'bg-primary/20'
                )}
              >
                <Icon
                  aria-hidden="true"
                  className="size-5"
                  strokeWidth={tab === id ? 2.25 : 1.75}
                />
              </span>
              {label}
            </button>
          ))}
        </div>

        {tab === 'overview' && (
          <div
            id={`${tabsId}-overview-panel`}
            role="tabpanel"
            aria-labelledby={`${tabsId}-overview-tab`}
            className={panelClasses}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Section title="Current release">
                <p className="font-mono text-sm">{app.currentReleaseId ?? 'Not deployed'}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {app.git?.deployedSha?.slice(0, 7) ?? 'Deployed commit unavailable'}
                </p>
              </Section>
              <Section title="Runtime">
                <div className="flex items-center justify-between max-lg:gap-2">
                  <span className="text-sm text-muted-foreground">
                    {app.runtime?.available ? app.runtime.serviceName : 'Runtime unavailable'}
                  </span>
                  <Badge
                    className="max-lg:shrink-0"
                    variant={app.runtime?.available ? 'success' : 'warning'}
                  >
                    {app.runtime?.available ? (app.runtime.activeState ?? 'active') : 'Unavailable'}
                  </Badge>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <dt className="text-muted-foreground">CPU</dt>
                    <dd className="mt-1 tabular-nums">
                      {app.runtime?.cpuPercent === undefined
                        ? '—'
                        : `${app.runtime.cpuPercent.toFixed(1)}%`}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Memory</dt>
                    <dd className="mt-1 tabular-nums">
                      {formatAppBytes(app.runtime?.memoryBytes)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Uptime</dt>
                    <dd className="mt-1">{formatUptime(app.runtime?.uptimeSeconds)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Restarts</dt>
                    <dd className="mt-1 tabular-nums">{app.runtime?.restartCount ?? '—'}</dd>
                  </div>
                </dl>
              </Section>
            </div>
            {activeOperation && (
              <Section title="Current operation">
                <button
                  type="button"
                  className="text-left text-sm font-medium text-primary hover:underline max-lg:min-h-11"
                  onClick={() => selectTab('deployments')}
                >
                  {snapshotUnavailable
                    ? `Last observed: ${activeOperation.step}`
                    : activeOperation.step}
                </button>
              </Section>
            )}
            {app.git && (
              <AutoUpdateStatus
                git={app.git}
                health={automationHealth}
                snapshotUnavailable={snapshotUnavailable}
                onOpenLogs={onOpenOperationLogs}
                now={automationHealth ? new Date(automationHealth.serverTime) : undefined}
              />
            )}
          </div>
        )}

        {tab === 'deployments' && (
          <div
            id={`${tabsId}-deployments-panel`}
            role="tabpanel"
            aria-labelledby={`${tabsId}-deployments-tab`}
            className={panelClasses}
          >
            {rollbackError && (
              <p
                role="alert"
                className="wrap-anywhere rounded-xl border border-destructive/25 bg-destructive/10 p-4 text-sm text-destructive"
              >
                {rollbackError}
              </p>
            )}
            {activeOperation && !deploymentLogs && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold">{activeOperation.title}</h3>
                  <p className="mt-1 wrap-anywhere text-xs text-muted-foreground">
                    {snapshotUnavailable
                      ? `Last observed: ${activeOperation.step}`
                      : activeOperation.step}
                  </p>
                </div>
                {onOpenDeploymentLogs && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => onOpenDeploymentLogs(activeOperation)}
                  >
                    <FileText aria-hidden="true" className="size-4" />
                    View live logs
                  </Button>
                )}
              </div>
            )}
            {deploymentLogs}
            <AppsDeploymentHistory
              app={app}
              rollbackReleaseId={rollbackReleaseId}
              rollbackDisabled={snapshotUnavailable || rollbackDisabled || Boolean(activeOperation)}
              onRollback={onRollback}
            />
          </div>
        )}

        {tab === 'logs' && (
          <div
            id={`${tabsId}-logs-panel`}
            role="tabpanel"
            className={panelClasses}
            aria-labelledby={`${tabsId}-logs-tab`}
          >
            <Section title="Runtime logs">
              <p className="text-sm text-muted-foreground">
                Open the latest journal entries for this app&apos;s service.
              </p>
              <Button type="button" size="sm" className="mt-4" onClick={onOpenRuntimeLogs}>
                <FileText className="h-3.5 w-3.5" />
                View runtime logs
              </Button>
            </Section>
          </div>
        )}

        {tab === 'settings' && (
          <div
            id={`${tabsId}-settings-panel`}
            role="tabpanel"
            aria-labelledby={`${tabsId}-settings-tab`}
            className={panelClasses}
          >
            <Section title="Runtime settings">
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Source</dt>
                  <dd className="mt-1 break-all">
                    {app.sourceType === 'git'
                      ? [app.git?.url, app.git?.subfolder].filter(Boolean).join(' · ')
                      : app.sourcePath}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Port</dt>
                  <dd className="mt-1 font-mono">127.0.0.1:{app.port}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Health check</dt>
                  <dd className="mt-1 font-mono">{app.healthCheckPath}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {isCurrentDomain(app.domain) ? 'Access' : 'TLS'}
                  </dt>
                  <dd className="mt-1">
                    {isCurrentDomain(app.domain)
                      ? app.visibility === 'public'
                        ? 'Public'
                        : 'Private'
                      : app.tlsEnabled
                        ? 'HTTPS requested'
                        : 'HTTP only'}
                  </dd>
                </div>
              </dl>
              <Button type="button" size="sm" variant="outline" className="mt-4" onClick={onEdit}>
                <Pencil className="h-3.5 w-3.5" />
                Edit configuration
              </Button>
            </Section>
            <Section title="Environment variables">
              {Object.entries(app.envVars).length ? (
                <div className="space-y-2">
                  {Object.entries(app.envVars).map(([key, value]) => (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 rounded-lg bg-muted/30 p-3"
                    >
                      <code className="min-w-0 truncate text-xs">{key}</code>
                      <div className="flex min-w-0 items-center gap-2">
                        <code className="truncate text-xs text-muted-foreground">
                          {revealed.has(key) ? value || '(empty)' : '••••••••••••'}
                        </code>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          aria-label={`${revealed.has(key) ? 'Hide' : 'Show'} ${key}`}
                          onClick={() =>
                            setRevealed((current) => {
                              const next = new Set(current);
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            })
                          }
                        >
                          {revealed.has(key) ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No environment variables configured.
                </p>
              )}
            </Section>
            <section className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
              <h3 className="text-sm font-semibold text-destructive">Danger zone</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Permanently remove this app, its service, releases, and managed configuration.
              </p>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="mt-4"
                onClick={onDelete}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete app
              </Button>
            </section>
          </div>
        )}
      </div>
    </Drawer>
  );
}
