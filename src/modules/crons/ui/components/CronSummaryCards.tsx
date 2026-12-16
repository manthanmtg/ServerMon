import { Server, UserRound } from 'lucide-react';
import { Card } from '@/components/ui/card';
import type { CronsSnapshot } from '../../types';
import { NextScheduledRunCard } from './NextScheduledRunCard';

export function CronSummaryCards({ summary }: { summary: CronsSnapshot['summary'] }) {
  const { total, active, disabled, userCrons, systemCrons, nextRunJob, nextRunTime } = summary;
  return (
    <Card className="grid overflow-hidden @3xl:grid-cols-[3fr_2fr]">
      <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-3 p-3 text-xs tabular-nums @lg:gap-6 @lg:px-6 @lg:py-4 @lg:text-sm">
        <div className="flex items-center gap-4">
          <svg
            viewBox="0 0 40 40"
            aria-hidden="true"
            className="hidden size-14 -rotate-90 fill-none stroke-4 @lg:block"
          >
            <circle cx="20" cy="20" r="17" className={total ? 'stroke-warning' : 'stroke-muted'} />
            {total > 0 && (
              <circle
                cx="20"
                cy="20"
                r="17"
                pathLength="100"
                strokeDasharray={`${(active / total) * 100} 100`}
                className="stroke-success"
              />
            )}
          </svg>
          <dl className="flex flex-col-reverse items-center gap-1">
            <dt className="text-muted-foreground">Total jobs</dt>
            <dd className="text-2xl font-semibold leading-none @lg:text-3xl">{total}</dd>
          </dl>
        </div>
        <dl className="space-y-2 border-l border-border pl-3 @lg:pl-6">
          <div className="flex flex-wrap items-center justify-between gap-x-1">
            <dt className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-success" />
              Active
            </dt>
            <dd className="font-semibold">{active}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-1">
            <dt className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-warning" />
              Disabled
            </dt>
            <dd className="font-semibold">{disabled}</dd>
          </div>
        </dl>
        <dl className="space-y-2 border-l border-border pl-3 @lg:pl-6">
          <div className="flex flex-wrap items-center justify-between gap-x-1">
            <dt className="flex items-center gap-1.5">
              <UserRound className="size-3.5 text-muted-foreground" />
              User
            </dt>
            <dd className="font-semibold">{userCrons}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-1">
            <dt className="flex items-center gap-1.5">
              <Server className="size-3.5 text-muted-foreground" />
              System
            </dt>
            <dd className="font-semibold">{systemCrons}</dd>
          </div>
        </dl>
      </div>
      <NextScheduledRunCard nextRunJob={nextRunJob} nextRunTime={nextRunTime} />
    </Card>
  );
}
