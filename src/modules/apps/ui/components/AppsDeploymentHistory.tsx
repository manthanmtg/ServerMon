'use client';

import { useId, useState } from 'react';
import { ChevronDown, History, RotateCcw } from 'lucide-react';
import { OperationLogViewer } from '@/components/operations/OperationLogViewer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { AppRelease, ManagedAppDTO } from '../../types';
import { isWorkerQueueOperation } from '../appPresentation';

const releaseStatuses = {
  active: { label: 'Current', variant: 'success', logStatus: 'succeeded' },
  superseded: { label: 'Superseded', variant: 'secondary', logStatus: 'succeeded' },
  failed: { label: 'Failed', variant: 'destructive', logStatus: 'failed' },
  building: { label: 'Building', variant: 'warning', logStatus: 'running' },
} as const;

interface AppsDeploymentHistoryProps {
  app: ManagedAppDTO;
  rollbackReleaseId?: string;
  rollbackDisabled: boolean;
  onRollback: (releaseId: string) => void;
}

function ReleaseTime({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

function ReleaseRow({
  release,
  app,
  open,
  onToggle,
  rollbackReleaseId,
  rollbackDisabled,
  onRollback,
}: AppsDeploymentHistoryProps & { release: AppRelease; open: boolean; onToggle: () => void }) {
  const outputId = useId();
  const isCurrent =
    app.currentReleaseId === release.id || (!app.currentReleaseId && release.status === 'active');
  const status =
    releaseStatuses[
      isCurrent ? 'active' : release.status === 'active' ? 'superseded' : release.status
    ];
  const operation = open
    ? [...app.operations]
        .reverse()
        .find(
          (entry) =>
            entry.releaseId === release.id &&
            (entry.type === 'deploy' || entry.type === 'update') &&
            !isWorkerQueueOperation(entry)
        )
    : undefined;

  return (
    <li className={cn('min-w-0 px-4 py-3 sm:px-5', isCurrent && 'bg-success/5')}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h4 className="wrap-anywhere font-mono text-sm font-semibold">{release.id}</h4>
            <Badge variant={status.variant}>{status.label}</Badge>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>
              Created <ReleaseTime value={release.createdAt} />
            </span>
            {release.activatedAt && (
              <span>
                {isCurrent ? 'Activated' : 'Last activated'}{' '}
                <ReleaseTime value={release.activatedAt} />
              </span>
            )}
            {release.commitSha && (
              <code title={release.commitSha}>{release.commitSha.slice(0, 7)}</code>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="min-h-11"
            aria-label={`${open ? 'Hide' : 'View'} logs for ${release.id}`}
            aria-expanded={open}
            aria-controls={outputId}
            onClick={onToggle}
          >
            {open ? 'Hide logs' : 'View logs'}
            <ChevronDown aria-hidden="true" className={cn('size-4', open && 'rotate-180')} />
          </Button>
          {!isCurrent && release.status === 'superseded' && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11"
              aria-label={`Rollback to ${release.id}`}
              disabled={rollbackDisabled}
              loading={rollbackReleaseId === release.id}
              onClick={() => onRollback(release.id)}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" />
              Rollback
            </Button>
          )}
        </div>
      </div>
      {release.error && (
        <p className="mt-2 wrap-anywhere text-sm text-destructive">{release.error}</p>
      )}
      <div id={outputId} hidden={!open}>
        {open && (
          <OperationLogViewer
            output={operation?.logs.length ? operation.logs : release.logs}
            status={status.logStatus}
            label={`Deployment logs for ${release.id}`}
            error={operation?.error === release.error ? undefined : operation?.error}
            compact={release.status === 'building'}
            maxHeightClassName="max-h-80 overscroll-contain"
            className="mt-3 border-t border-border pt-2"
            downloadableFilename={`${app.slug}-${release.id}.log`}
            emptyMessage={
              release.status === 'building' ? 'Waiting for build output…' : 'No logs captured.'
            }
          />
        )}
      </div>
    </li>
  );
}

export function AppsDeploymentHistory(props: AppsDeploymentHistoryProps) {
  const [openReleaseId, setOpenReleaseId] = useState<string>();
  const headingId = useId();
  const { app } = props;

  return (
    <section
      aria-labelledby={headingId}
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/20 px-4 py-3 sm:px-5">
        <h3 id={headingId} className="flex items-center gap-2 text-sm font-semibold">
          <History aria-hidden="true" className="size-4 text-muted-foreground" />
          Deployment history
        </h3>
        <span className="text-xs tabular-nums text-muted-foreground">
          {app.releases.length} {app.releases.length === 1 ? 'release' : 'releases'}
        </span>
      </div>
      {app.releases.length ? (
        <ol className="divide-y divide-border">
          {[...app.releases].reverse().map((release) => (
            <ReleaseRow
              {...props}
              key={release.id}
              release={release}
              open={openReleaseId === release.id}
              onToggle={() =>
                setOpenReleaseId((current) => (current === release.id ? undefined : release.id))
              }
            />
          ))}
        </ol>
      ) : (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">
          No deployment history yet.
        </p>
      )}
    </section>
  );
}
