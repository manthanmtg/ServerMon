import { Timer } from 'lucide-react';
import type { CronsSnapshot } from '../../types';
import { LiveCountdown } from './LiveTime';

type NextScheduledRunCardProps = Pick<CronsSnapshot['summary'], 'nextRunJob' | 'nextRunTime'>;

export function NextScheduledRunCard({ nextRunJob, nextRunTime }: NextScheduledRunCardProps) {
  return (
    <div className="flex min-w-0 flex-col justify-center gap-1.5 border-t border-border bg-primary/5 p-3 @lg:px-5 @3xl:border-t-0 @3xl:border-l">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Timer className="size-4 text-primary" /> Next run
        </span>
        {nextRunTime && (
          <time dateTime={nextRunTime} className="font-mono text-sm font-semibold tabular-nums">
            <LiveCountdown targetIso={nextRunTime} />
          </time>
        )}
      </div>
      {nextRunTime ? (
        <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted-foreground">
          <code className="min-w-0 truncate text-foreground" title={nextRunJob}>
            {nextRunJob || 'Unknown job'}
          </code>
          <time dateTime={nextRunTime}>
            {new Date(nextRunTime).toLocaleString(undefined, {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
              timeZoneName: 'short',
            })}
          </time>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No upcoming runs</p>
      )}
    </div>
  );
}
