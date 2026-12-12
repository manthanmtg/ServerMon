'use client';

import { useState } from 'react';
import { ChevronDown, MoreHorizontal, Play, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import type { AIRunnerScheduleDTO } from '../../types';
import { formatScheduleDate, getScheduleStatusVariant, humanizeCron } from '../utils';

interface ScheduleRow {
  schedule: AIRunnerScheduleDTO;
  prompt: string;
  profile: string;
  workspace: string;
  next: string;
  missing: string[];
}

export function RunnerMobileSchedules({
  rows,
  queueEnabled,
  queuePending,
  nextLaunch,
  onNew,
  onToggleQueue,
  onVisualize,
  onBulkEdit,
  onEdit,
  onDuplicate,
  onDelete,
  onToggle,
  onRun,
  isPending,
}: {
  rows: ScheduleRow[];
  queueEnabled: boolean;
  queuePending: boolean;
  nextLaunch: string;
  onNew: () => void;
  onToggleQueue: () => void;
  onVisualize: () => void;
  onBulkEdit: () => void;
  onEdit: (row: AIRunnerScheduleDTO) => void;
  onDuplicate: (row: AIRunnerScheduleDTO) => void;
  onDelete: (id: string) => void;
  onToggle: (id: string) => void;
  onRun: (row: AIRunnerScheduleDTO) => void;
  isPending: (key: string) => boolean;
}) {
  const [toolsOpen, setToolsOpen] = useState(false);

  return (
    <section aria-label="Schedule list" className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card p-3">
        <div className="min-w-0">
          <Badge variant={queueEnabled ? 'success' : 'warning'}>
            {queueEnabled ? 'Auto-queue on' : 'Auto-queue paused'}
          </Badge>
          <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">{nextLaunch}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button className="min-h-11" onClick={onNew}>
            <Plus className="size-4" aria-hidden="true" /> New schedule
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-11"
            aria-label="Schedule tools"
            onClick={() => setToolsOpen(true)}
          >
            <MoreHorizontal className="size-5" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <Dialog
        open={toolsOpen}
        onOpenChange={setToolsOpen}
        title="Schedule tools"
        className="items-end p-0"
        contentClassName="max-w-none rounded-b-none pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid gap-2">
          <Button
            variant="outline"
            className="min-h-11 justify-start"
            onClick={() => {
              setToolsOpen(false);
              onVisualize();
            }}
          >
            Upcoming schedule
          </Button>
          <Button
            variant="outline"
            className="min-h-11 justify-start"
            onClick={() => {
              setToolsOpen(false);
              onBulkEdit();
            }}
          >
            Bulk edit schedules
          </Button>
          <Button
            variant={queueEnabled ? 'destructive' : 'default'}
            className="min-h-11 justify-start"
            loading={queuePending}
            onClick={onToggleQueue}
          >
            {queueEnabled ? 'Pause all automatic scheduling' : 'Resume automatic scheduling'}
          </Button>
        </div>
      </Dialog>
      {rows.map(({ schedule, prompt, profile, workspace, next, missing }) => (
        <article
          key={schedule._id}
          className="rounded-2xl border border-border/70 bg-card shadow-sm"
        >
          <div className="px-3.5 pt-3">
            <div className="flex flex-wrap items-start justify-between gap-1.5">
              <h3 className="min-w-0 text-sm font-semibold wrap-anywhere">{schedule.name}</h3>
              <Badge variant={schedule.enabled ? 'success' : 'secondary'}>
                {schedule.enabled ? 'Enabled' : 'Paused'}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">
              {humanizeCron(schedule.cronExpression)}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="font-medium wrap-anywhere">{next}</span>
              {schedule.lastRunStatus && (
                <Badge variant={getScheduleStatusVariant(schedule.lastRunStatus)}>
                  Last {schedule.lastRunStatus}
                </Badge>
              )}
            </div>
            {missing.length > 0 && (
              <p className="mt-2 text-xs font-medium text-destructive">
                Repair missing {missing.join(', ')} to run this schedule.
              </p>
            )}
          </div>
          <details className="group px-3.5">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
              <ChevronDown
                className="size-4 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />{' '}
              Details
            </summary>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 pb-3 text-xs">
              <dt className="text-muted-foreground">Prompt</dt>
              <dd className="wrap-anywhere">{prompt}</dd>
              <dt className="text-muted-foreground">Profile</dt>
              <dd className="wrap-anywhere">{profile}</dd>
              <dt className="text-muted-foreground">Workspace</dt>
              <dd className="wrap-anywhere">{workspace}</dd>
              <dt className="text-muted-foreground">Next launch</dt>
              <dd>{formatScheduleDate(schedule.nextRunTime)}</dd>
              <dt className="text-muted-foreground">Last run</dt>
              <dd>{schedule.lastRunAt ? formatScheduleDate(schedule.lastRunAt) : 'No runs yet'}</dd>
            </dl>
          </details>
          <div className="flex flex-wrap items-center gap-1 border-t border-border/60 px-2 py-1">
            <Button
              size="sm"
              className="min-h-11"
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                onRun(schedule);
              }}
              disabled={missing.length > 0}
              loading={isPending(`schedule:run:${schedule._id}`)}
            >
              <Play aria-hidden="true" className="size-4" /> Run now
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="min-h-11"
              onClick={() => onToggle(schedule._id)}
              disabled={!schedule.enabled && missing.length > 0}
              loading={isPending(`schedule:toggle:${schedule._id}`)}
            >
              {schedule.enabled ? 'Pause' : 'Enable'}
            </Button>
            <Button size="sm" variant="ghost" className="min-h-11" onClick={() => onEdit(schedule)}>
              {missing.length ? 'Repair' : 'Edit'}
            </Button>
            <details className="relative ml-auto">
              <summary
                aria-label={`Actions for ${schedule.name}`}
                className="flex size-11 cursor-pointer list-none items-center justify-center rounded-xl hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              >
                <MoreHorizontal aria-hidden="true" className="size-5" />
              </summary>
              <div className="absolute right-0 z-10 grid w-36 rounded-xl border border-border bg-popover p-1 shadow-lg">
                <Button
                  variant="ghost"
                  className="min-h-11 justify-start"
                  onClick={() => onDuplicate(schedule)}
                  loading={isPending(`schedule:duplicate:${schedule._id}`)}
                >
                  Duplicate
                </Button>
                <Button
                  variant="ghost"
                  className="min-h-11 justify-start text-destructive"
                  onClick={() => onDelete(schedule._id)}
                  loading={isPending(`schedule:delete:${schedule._id}`)}
                >
                  Delete
                </Button>
              </div>
            </details>
          </div>
        </article>
      ))}
      {!rows.length && (
        <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          No schedules yet. Create one to run a saved prompt automatically.
        </p>
      )}
    </section>
  );
}
