import { CircleAlert, CircleCheck, Clock3, LoaderCircle } from 'lucide-react';
import type { ManagedDatabaseDTO } from '../types';

export interface DatabaseOperationStatusProps {
  database: ManagedDatabaseDTO;
}

export function formatDatabaseDateTime(value: string | undefined): string {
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

export function DatabaseOperationStatus({ database }: DatabaseOperationStatusProps) {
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
      <time dateTime={time} title={formatDatabaseDateTime(time)}>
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
