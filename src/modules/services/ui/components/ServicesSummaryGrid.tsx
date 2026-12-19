import { Activity, CircleAlert, Cog, Play } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { ServicesSnapshot } from '../../types';

export function ServicesSummaryGrid({ summary }: { summary: ServicesSnapshot['summary'] }) {
  const { healthScore, total, running, failed } = summary;
  const stats = [
    {
      label: 'Health',
      value: healthScore,
      icon: Activity,
      color:
        healthScore >= 90
          ? 'text-success'
          : healthScore >= 70
            ? 'text-warning'
            : 'text-destructive',
    },
    { label: 'Total', value: total, icon: Cog, color: 'text-primary' },
    { label: 'Running', value: running, icon: Play, color: 'text-success' },
    {
      label: 'Failed',
      value: failed,
      icon: CircleAlert,
      color: failed ? 'text-destructive' : 'text-muted-foreground',
    },
  ];
  return (
    <Card>
      <dl className="grid grid-cols-4 divide-x divide-border py-3">
        {stats.map(({ label, value, icon: Icon, color }) => (
          <div
            key={label}
            className="flex flex-col items-center gap-1 @min-[34rem]:flex-row @min-[34rem]:justify-center @min-[34rem]:gap-3"
          >
            <dt className="flex items-center gap-2 text-xs text-muted-foreground @min-[44rem]:text-sm">
              <Icon aria-hidden="true" className={cn('hidden size-4 @min-[40rem]:block', color)} />
              {label}
            </dt>
            <dd className={cn('text-lg font-semibold tabular-nums @min-[34rem]:text-xl', color)}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
