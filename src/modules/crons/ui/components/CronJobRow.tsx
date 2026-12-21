'use client';

import { memo } from 'react';
import { Button } from '@/components/ui/button';
import {
  Check,
  LockKeyhole,
  ChevronRight,
  Copy,
  Edit3,
  LoaderCircle,
  Pause,
  Play,
  Trash2,
  Zap,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { CronJob, CronRunStatus } from '../../types';
import { NextRunsPanel } from './NextRunsPanel';
import { PastRunsPanel } from './PastRunsPanel';
import { LiveCountdown } from './LiveTime';

export type CronJobPendingAction = 'toggle' | 'run' | 'delete';

interface CronJobRowProps {
  job: CronJob;
  isExpanded: boolean;
  onToggleExpand: (jobId: string) => void;
  onToggle: (job: CronJob) => void;
  onEdit: (job: CronJob) => void;
  onRun: (job: CronJob) => void;
  onDelete: (job: CronJob) => void;
  onCopy: (job: CronJob) => void;
  isCopied: boolean;
  pendingAction: CronJobPendingAction | null;
  onShowOutput: (run: CronRunStatus) => void;
}

export const CronJobRow = memo(function CronJobRow({
  job,
  isExpanded,
  onToggleExpand,
  onToggle,
  onEdit,
  onRun,
  onDelete,
  onCopy,
  isCopied,
  pendingAction,
  onShowOutput,
}: CronJobRowProps) {
  const actions = [
    {
      label: job.enabled ? 'Disable' : 'Enable',
      icon: job.enabled ? Pause : Play,
      handler: onToggle,
      pending: 'toggle',
    },
    { label: 'Edit', icon: Edit3, handler: onEdit },
    { label: 'Run Now', icon: Zap, handler: onRun, pending: 'run' },
    { label: 'Delete', icon: Trash2, handler: onDelete, pending: 'delete' },
  ];
  const nextRun = job.nextRuns[0];
  return (
    <tbody
      className={cn(
        'block min-w-0 rounded-xl border border-border bg-card shadow-sm @4xl:table-row-group @4xl:border-0 @4xl:shadow-none',
        isExpanded && 'col-span-full'
      )}
    >
      <tr
        data-testid="cron-job-row"
        className={cn(
          'grid grid-cols-[auto_1fr_auto] items-center gap-x-2 px-3 pb-2 @4xl:table-row @4xl:border-t @4xl:border-border @4xl:hover:bg-muted/25',
          isExpanded && 'bg-muted/25'
        )}
      >
        <td className="col-start-3 row-start-1 -mr-2 @4xl:pl-1">
          <Button
            size="icon"
            variant="ghost"
            aria-expanded={isExpanded}
            aria-label={`${isExpanded ? 'Hide' : 'Show'} next runs for ${job.command}`}
            onClick={() => onToggleExpand(job.id)}
            className="h-11 w-11 text-muted-foreground"
          >
            <ChevronRight
              className={cn('size-4 transition-transform', isExpanded && 'rotate-90')}
            />
          </Button>
        </td>
        <td className="col-span-full row-start-2 min-w-0 py-1 @4xl:py-3 @4xl:pr-4">
          {job.comment && (
            <p className="mb-1 truncate font-medium" title={job.comment}>
              {job.comment}
            </p>
          )}
          <code
            className={cn(
              'line-clamp-2 [overflow-wrap:anywhere] font-mono text-xs leading-5',
              job.comment && 'text-muted-foreground'
            )}
            title={job.command}
          >
            {job.command}
          </code>
        </td>
        <td className="col-start-1 row-start-1">
          <Badge variant={job.enabled ? 'success' : 'secondary'}>
            {job.enabled ? 'Active' : 'Disabled'}
          </Badge>
        </td>
        <td className="col-span-full row-start-3 flex min-w-0 flex-wrap items-center gap-x-3 pb-2 @4xl:table-cell @4xl:py-2 @4xl:pr-3">
          <button
            type="button"
            onClick={() => onCopy(job)}
            title="Copy expression"
            aria-label={isCopied ? 'Expression copied' : `Copy expression ${job.expression}`}
            className="group flex min-h-11 max-w-full items-center gap-2 rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring"
          >
            <code className="rounded-md bg-muted px-2 py-1 font-mono text-xs break-all group-hover:bg-accent">
              {job.expression}
            </code>
            {isCopied ? (
              <Check className="size-3.5 shrink-0 text-success" />
            ) : (
              <Copy className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
            )}
          </button>
          {job.description && (
            <p className="flex-1 min-w-28 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {job.description}
            </p>
          )}
        </td>
        <td className="col-start-2 row-start-1 min-w-0 text-xs @4xl:pr-3">
          <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground @4xl:block">
            <span className="truncate @4xl:block @4xl:text-foreground" title={job.user}>
              {job.user}
            </span>
            <span aria-hidden="true" className="@4xl:hidden">
              ·
            </span>
            <span className="truncate @4xl:mt-1 @4xl:block" title={job.sourceFile}>
              {job.source}
            </span>
          </div>
        </td>
        <td className="col-span-full row-start-4 border-t border-border py-2 text-xs @4xl:border-0 @4xl:pr-2">
          <div className="flex flex-wrap items-center justify-between gap-1 @4xl:block">
            <span className="text-muted-foreground @4xl:hidden">Next run</span>
            {nextRun ? (
              <time
                dateTime={nextRun}
                title={new Date(nextRun).toLocaleString()}
                className="font-mono tabular-nums"
              >
                <LiveCountdown targetIso={nextRun} />
              </time>
            ) : (
              <span className="text-muted-foreground">Not scheduled</span>
            )}
          </div>
        </td>
        <td className="col-span-full row-start-5 border-t border-border @4xl:border-0">
          {job.source === 'user' ? (
            <div className="grid grid-cols-4 @4xl:px-1">
              {actions.map(({ label, icon: Icon, handler, pending }) => (
                <Button
                  key={label}
                  variant="ghost"
                  title={label}
                  aria-label={label}
                  disabled={pendingAction !== null}
                  onClick={() => handler(job)}
                  className={cn(
                    'h-auto flex-col gap-1 px-0 py-2 text-xs sm:min-h-11 @4xl:py-0',
                    pending === 'delete' &&
                      'text-destructive hover:bg-destructive/10 hover:text-destructive',
                    pending === 'run' && 'text-primary hover:bg-primary/10 hover:text-primary'
                  )}
                >
                  {pending !== undefined && pendingAction === pending ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Icon className="size-4" />
                  )}
                  <span className="@4xl:hidden">{pending === 'run' ? 'Run' : label}</span>
                </Button>
              ))}
            </div>
          ) : (
            <span className="flex items-center gap-1.5 pt-2 text-xs text-muted-foreground @4xl:justify-center @4xl:pt-0">
              <LockKeyhole className="size-3.5" /> Read-only
            </span>
          )}
        </td>
      </tr>
      {isExpanded && (
        <tr className="block border-t border-border bg-muted/25 @4xl:table-row">
          <td colSpan={7} className="block p-3 @4xl:table-cell @4xl:p-5">
            <div className="grid gap-5 @2xl:grid-cols-2">
              <div className="min-w-0 space-y-2 text-xs [overflow-wrap:anywhere]">
                <h3 className="font-semibold">Full command</h3>
                <code className="block rounded-lg border border-border bg-background p-3 whitespace-pre-wrap">
                  {job.command}
                </code>
                {job.comment && <p>{job.comment}</p>}
                <p className="text-muted-foreground">
                  {job.user} · {job.sourceFile || job.source}
                </p>
              </div>
              <NextRunsPanel job={job} />
              {job.source === 'user' && (
                <div className="col-span-full min-w-0">
                  <PastRunsPanel jobId={job.id} onShowOutput={onShowOutput} />
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </tbody>
  );
});

CronJobRow.displayName = 'CronJobRow';
