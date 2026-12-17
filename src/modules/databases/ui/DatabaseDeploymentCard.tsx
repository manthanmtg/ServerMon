import { memo, useId, useRef, useState } from 'react';
import { DatabaseControls, type DatabaseSection } from './DatabaseControls';
import {
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Clock3,
  Copy,
  Globe2,
  HardDrive,
  Lock,
  LoaderCircle,
  Logs,
  Play,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { ManagedDatabaseDTO } from '../types';

export type DatabaseAction = 'start' | 'stop' | 'restart';

const smallButtonLinkClassName =
  'inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-transparent px-3 text-xs font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:h-8 sm:w-auto';

const mobileFriendlyActionClassName = 'h-11 w-full sm:h-8 sm:w-auto';

interface DatabaseDeploymentCardProps {
  target: string;
  hostLabel?: string;
  gateway: boolean;
  canTransfer: boolean;
  onOperate: (id: string, action: Record<string, unknown>) => Promise<void>;
  database: ManagedDatabaseDTO;
  isWorking: boolean;
  isExpanded: boolean;
  copiedConnectionId: string | null;
  operationLogs: string[];
  onDeploy: (database: ManagedDatabaseDTO) => void;
  onAction: (database: ManagedDatabaseDTO, nextAction: DatabaseAction) => void;
  onCopyConnection: (value: string, databaseId?: string) => void;
  onToggleExpanded: (databaseId: string) => void;
}

function StatusBadge({ status }: { status: ManagedDatabaseDTO['status'] }) {
  const variants: Record<ManagedDatabaseDTO['status'], BadgeVariant> = {
    draft: 'secondary',
    deploying: 'warning',
    running: 'success',
    stopped: 'outline',
    failed: 'destructive',
    unknown: 'secondary',
  };

  return <Badge variant={variants[status]}>{status}</Badge>;
}

function formatDateTime(value: string | undefined): string {
  if (!value) return 'Not used yet';
  return new Date(value).toLocaleString();
}

const operationNames: Record<string, string> = {
  check: 'Health check',
  deploy: 'Deployment',
  start: 'Database startup',
  stop: 'Database shutdown',
  restart: 'Database restart',
  backup: 'Backup',
  restore: 'Restore',
  configure: 'Backup schedule update',
  renew: 'TLS certificate renewal',
  rotate: 'Password change',
  reader: 'Read-only account update',
  dropReader: 'Read-only account removal',
  transfer: 'Transfer to hub',
  retire: 'Database retirement',
  purge: 'Permanent deletion',
};

function OperationStatus({ database }: { database: ManagedDatabaseDTO }) {
  const { operation, observed, status } = database;
  if (!operation) return null;
  const { action, state, stage, updatedAt } = operation;
  const name = operationNames[action] ?? 'Database operation';
  const initialStage = 'Checking ' + action;

  if (state === 'queued' || state === 'running') {
    const queued = state === 'queued';
    const generic = [initialStage, 'Waiting for worker', action + ' running'].includes(stage);
    return (
      <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        {queued ? (
          <Clock3 aria-hidden className="size-4 shrink-0" />
        ) : (
          <LoaderCircle aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" />
        )}
        <span className="wrap-anywhere">
          {queued ? name + ' queued' : generic ? name + ' in progress' : stage}
        </span>
      </div>
    );
  }

  const check = action === 'check';
  // A completed check can report a stopped container. Background probes can also
  // update the observation without replacing the last manual job.
  const latestCheck =
    check &&
    (state === 'succeeded' ||
      (state === 'failed' && observed && Date.parse(observed.checkedAt) > Date.parse(updatedAt)))
      ? observed
      : undefined;
  if (check && state === 'succeeded' && !latestCheck) return null;
  if (latestCheck && (status === 'stopped' || (latestCheck.healthy && status !== 'running')))
    return null;
  const time = latestCheck?.checkedAt ?? updatedAt;
  const passed = latestCheck?.healthy ?? state === 'succeeded';

  if (!passed) {
    const interrupted = state === 'interrupted';
    const detail = latestCheck
      ? latestCheck.error
      : stage === action + ' ' + state
        ? ''
        : stage.replace(initialStage + ' failed. ', '').replace(' failed. ', ' — ');
    return (
      <div role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm">
        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="min-w-0 wrap-anywhere">
          <p className="font-medium">
            {name} {interrupted ? 'interrupted' : 'failed'}
          </p>
          {detail && detail !== 'Database check failed' && <p>{detail}</p>}
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
    >
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
        <CircleCheck aria-hidden className="size-4 text-success" />
        {check ? 'Health check passed' : name + ' completed'}
      </span>
      <time dateTime={time} title={formatDateTime(time)}>
        {new Date(time).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })}
      </time>
    </div>
  );
}

export const DatabaseDeploymentCard = memo(function DatabaseDeploymentCard({
  database,
  target,
  hostLabel,
  gateway,
  canTransfer,
  onOperate,
  isWorking,
  isExpanded,
  copiedConnectionId,
  operationLogs,
  onDeploy,
  onAction,
  onCopyConnection,
  onToggleExpanded,
}: DatabaseDeploymentCardProps) {
  const published = database.publicRoute || !!database.endpoint;
  const unknown = database.managedBy?.available === false;
  const setup = database.setup;
  const settingUp = !!setup && setup.stage !== 'failed';
  const [section, setSection] = useState<DatabaseSection>(setup ? 'Network & TLS' : 'Health');
  const [previousEndpoint, rememberEndpoint] = useState<ManagedDatabaseDTO['endpoint']>();
  const networkRef = useRef<HTMLButtonElement>(null);
  const lockId = useId();
  const unavailable =
    settingUp || isWorking || database.legacy || !!database.retiredAt || database.restoring;
  const blocked = unavailable || !!database.endpoint;
  const remote = target !== 'hub';
  const showGuidance =
    !database.managedBy && !database.legacy && !database.retiredAt && !database.restoring;
  const lockDescription = showGuidance && database.endpoint ? lockId : undefined;
  function openNetwork() {
    setSection('Network & TLS');
    if (!isExpanded) onToggleExpanded(database.id);
    requestAnimationFrame(() => {
      networkRef.current?.focus({ preventScroll: true });
      networkRef.current?.scrollIntoView?.({ block: 'center' });
    });
  }

  const activityLines = [...(database.logs ?? []), ...operationLogs];
  const latestActivity = activityLines.at(-1) ?? 'No deployment activity yet.';
  const explorerIdleTimeoutMinutes = database.explorer?.idleTimeoutMinutes ?? 30;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="break-all text-base">{database.name}</CardTitle>
              <StatusBadge status={database.status} />
              {hostLabel && <Badge variant="outline">{hostLabel}</Badge>}
              {database.managedBy && (
                <Badge variant="secondary">Managed by {database.managedBy.name}</Badge>
              )}
              <Badge variant="outline">{database.image}</Badge>
              <Badge variant={published ? 'warning' : 'secondary'}>
                {unknown ? (
                  <ShieldAlert className="h-3 w-3" />
                ) : published ? (
                  <Globe2 className="h-3 w-3" />
                ) : (
                  <Lock className="h-3 w-3" />
                )}
                {database.retiredAt
                  ? 'Retired'
                  : database.restoring
                    ? 'Restore isolated'
                    : database.legacy
                      ? 'Legacy · verify binding'
                      : database.endpoint
                        ? 'Hub · ' + database.endpoint.status
                        : database.publicRoute
                          ? 'Public'
                          : unknown
                            ? 'Endpoint status unavailable'
                            : 'Local only'}
              </Badge>
            </div>
            <CardDescription className="mt-2">
              {database.bindAddress}:{database.port} to container {database.internalPort}
            </CardDescription>
            {database.managedBy && (
              <p className="mt-1 text-sm text-muted-foreground">
                Read only ·{' '}
                {database.managedBy.url ? (
                  <a
                    className="font-medium text-primary underline underline-offset-2"
                    href={database.managedBy.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Manage on {database.managedBy.name}
                  </a>
                ) : (
                  <>Manage this database on {database.managedBy.name}</>
                )}
              </p>
            )}
            {database.endpoint && (!isExpanded || database.managedBy) && (
              <p className="mt-1 [overflow-wrap:anywhere] text-sm">
                {database.endpoint.host}:{database.endpoint.port}{' '}
                <span className="whitespace-nowrap">
                  · {database.endpoint.connections}{' '}
                  {database.endpoint.connections === 1 ? 'connection' : 'connections'}
                </span>
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {!database.managedBy && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  className={mobileFriendlyActionClassName}
                  onClick={() => onDeploy(database)}
                  aria-describedby={lockDescription}
                  disabled={blocked}
                  loading={isWorking}
                  aria-label={`Deploy ${database.name}`}
                >
                  <Play className="h-4 w-4" />
                  Deploy
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className={mobileFriendlyActionClassName}
                  onClick={() => onAction(database, 'restart')}
                  aria-describedby={lockDescription}
                  disabled={blocked || database.status === 'draft'}
                >
                  <RefreshCw className="h-4 w-4" />
                  Restart
                </Button>
                {!unavailable && database.status === 'running' ? (
                  <a
                    className={smallButtonLinkClassName}
                    href={`/databases/explore/${database.id}${remote ? '?nodeId=' + encodeURIComponent(target) : ''}`}
                    aria-label={`Explore ${database.name}`}
                  >
                    <Search className="h-4 w-4" />
                    Explore
                  </a>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className={mobileFriendlyActionClassName}
                    disabled
                  >
                    <Search className="h-4 w-4" />
                    Explore
                  </Button>
                )}
                {database.status === 'running' ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className={mobileFriendlyActionClassName}
                    aria-describedby={lockDescription}
                    disabled={blocked}
                    onClick={() => onAction(database, 'stop')}
                  >
                    <Square className="h-4 w-4" />
                    Stop
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className={mobileFriendlyActionClassName}
                    onClick={() => onAction(database, 'start')}
                    disabled={unavailable || database.status === 'draft'}
                  >
                    <Power className="h-4 w-4" />
                    Start
                  </Button>
                )}
              </>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="col-span-2 h-11 w-full sm:h-8 sm:w-auto"
              aria-expanded={isExpanded}
              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${database.name}`}
              onClick={() => onToggleExpanded(database.id)}
            >
              {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              {isExpanded ? 'Less' : 'More'}
            </Button>
          </div>
        </div>
        {showGuidance && database.endpoint && (
          <div className="flex flex-col gap-3 rounded-lg bg-muted/50 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
            <p id={lockId} className="flex items-start gap-2">
              <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>
                Disable the public endpoint before deploying, restarting or stopping. This
                disconnects clients.
              </span>
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-11 shrink-0 sm:h-8"
              aria-label={`Open Network & TLS for ${database.name}`}
              onClick={openNetwork}
            >
              Network &amp; TLS
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-3">
          <div className="rounded-lg bg-muted/40 p-3">
            <div className="text-xs text-muted-foreground">Configured binding</div>
            <div className="mt-1 truncate font-medium">
              {database.bindAddress}:{database.port}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              Container {database.internalPort}
            </div>
          </div>
          <div className="rounded-lg bg-muted/40 p-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <HardDrive className="h-3.5 w-3.5" />
              Data path
            </div>
            <code className="mt-1 block break-all text-xs text-foreground">
              {database.dataPath}
            </code>
          </div>
          <div className="rounded-lg bg-muted/40 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Copy className="h-3.5 w-3.5" />
                  Host-local connection
                </div>
                <code className="mt-1 block truncate text-xs text-foreground">
                  {database.connection.maskedUri}
                </code>
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8 shrink-0"
                aria-label={`Copy connection string for ${database.name}`}
                onClick={() => onCopyConnection(database.connection.maskedUri, database.id)}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>
            {copiedConnectionId === database.id && (
              <div className="mt-1 text-xs font-medium text-success">Copied</div>
            )}
          </div>
        </div>

        {setup && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm">
            {setup.stage === 'failed' ? (
              <p role="alert" className="text-destructive">
                {setup.error}
              </p>
            ) : (
              <span role="status">
                {setup.stage === 'deploy'
                  ? '1 of 3 · Deploying and verifying TLS'
                  : setup.stage === 'backup'
                    ? '2 of 3 · Creating the first encrypted backup'
                    : '3 of 3 · Publishing through the hub'}
              </span>
            )}
            {setup.stage !== 'publish' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (
                    !settingUp ||
                    window.confirm(
                      'Cancel automatic publication? Any deployment or backup already running will finish privately.'
                    )
                  )
                    void onOperate(database.id, { action: 'cancel-setup' });
                }}
              >
                {settingUp ? 'Cancel publication' : 'Dismiss'}
              </Button>
            )}
          </div>
        )}
        {!settingUp && <OperationStatus database={database} />}
        {database.legacy && (
          <p className="text-sm text-warning">
            Legacy database. Verify ownership, backup and migrate before using managed controls.
          </p>
        )}
        {isExpanded && !settingUp && !database.legacy && (
          <DatabaseControls
            previousEndpoint={previousEndpoint}
            rememberEndpoint={rememberEndpoint}
            section={section}
            setSection={setSection}
            networkRef={networkRef}
            database={database}
            target={target}
            machine={hostLabel ?? (remote ? 'the Fleet machine' : 'this machine')}
            gateway={gateway}
            canTransfer={canTransfer}
            busy={isWorking}
            run={onOperate}
          />
        )}
        {isExpanded && (section !== 'Network & TLS' || database.managedBy || database.legacy) && (
          <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 lg:grid-cols-[1.2fr_0.8fr]">
            <div className="space-y-3">
              <div className="rounded-lg border border-border bg-muted/25 p-3">
                <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <HardDrive className="h-3.5 w-3.5" />
                  Full data path
                </div>
                <code className="break-all text-xs text-foreground">{database.dataPath}</code>
              </div>
              <div className="rounded-lg border border-border bg-muted/25 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <Copy className="h-3.5 w-3.5" />
                    Host-local connection string
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Copy masked connection string for ${database.name}`}
                    onClick={() => onCopyConnection(database.connection.maskedUri, database.id)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedConnectionId === database.id ? 'Copied' : 'Copy'}
                  </Button>
                </div>
                <code className="break-all text-xs text-foreground">
                  {database.connection.maskedUri}
                </code>
              </div>
              <div className="rounded-lg border border-border bg-muted/25 p-3">
                <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Logs className="h-3.5 w-3.5" />
                  Latest activity
                </div>
                <code className="break-all text-xs text-foreground">{latestActivity}</code>
              </div>
              {!database.managedBy && !remote && (
                <div className="rounded-lg border border-border bg-muted/25 p-3">
                  <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <Power className="h-3.5 w-3.5" />
                    Explorer auto-stop
                  </div>
                  <div className="space-y-1 text-xs text-muted-foreground">
                    <div>
                      Stops after {explorerIdleTimeoutMinutes} minutes without explorer activity.
                    </div>
                    <div>Last used {formatDateTime(database.explorer?.lastAccessedAt)}</div>
                    {database.explorer?.status === 'running' && database.explorer.idleExpiresAt && (
                      <div>Stops at {formatDateTime(database.explorer?.idleExpiresAt)}</div>
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="space-y-2 rounded-lg border border-border bg-background p-3">
              <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <ShieldAlert className="h-3.5 w-3.5" />
                Security notes
              </div>
              <ul className="space-y-1.5 text-xs leading-5 text-muted-foreground">
                {database.securityNotes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
            <div className="space-y-2 rounded-lg border border-border bg-background p-3 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Logs className="h-3.5 w-3.5" />
                  Activity
                </div>
                {isWorking && (
                  <Badge variant="warning">
                    <LoaderCircle className="h-3 w-3 animate-spin" />
                    {database.operation?.action && database.operation.action !== 'deploy'
                      ? 'Working'
                      : 'Deploying'}
                  </Badge>
                )}
              </div>
              <div
                aria-label={`${database.name} activity log`}
                className="max-h-40 overflow-auto rounded-md bg-muted/25 p-3 font-mono text-[11px] leading-5 text-muted-foreground"
              >
                {activityLines.length > 0 ? (
                  activityLines
                    .slice(-16)
                    .map((line, index) => <div key={`${line}-${index}`}>{line}</div>)
                ) : (
                  <div>No deployment activity yet.</div>
                )}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
});
