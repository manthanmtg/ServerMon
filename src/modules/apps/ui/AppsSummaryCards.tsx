import { Activity, Boxes, Server, XCircle } from 'lucide-react';

interface AppsSummaryCardsProps {
  summary: {
    total: number;
    running: number;
    failed: number;
  };
  activeOperations: number;
}

export function AppsSummaryCards({ summary, activeOperations }: AppsSummaryCardsProps) {
  const metrics = [
    {
      label: 'Managed apps',
      shortLabel: 'Total',
      count: summary.total,
      icon: Boxes,
      color: 'text-primary',
    },
    { label: 'Running', count: summary.running, icon: Server, color: 'text-success' },
    { label: 'Failed', count: summary.failed, icon: XCircle, color: 'text-destructive' },
    {
      label: 'Active operations',
      shortLabel: 'Active ops',
      count: activeOperations,
      icon: Activity,
      color: 'text-warning',
    },
  ];
  return (
    <dl className="grid grid-cols-4 divide-x divide-border rounded-xl border border-border bg-card py-3 shadow-sm sm:gap-3 sm:divide-x-0 sm:border-0 sm:bg-transparent sm:py-0 sm:shadow-none">
      {metrics.map(({ label, shortLabel, count, icon: Icon, color }) => (
        <div
          key={label}
          className="grid justify-items-center gap-0.5 sm:grid-cols-[auto_1fr] sm:items-center sm:justify-items-start sm:gap-x-3 sm:rounded-xl sm:border sm:border-border sm:bg-card sm:p-3 sm:shadow-sm lg:p-4"
        >
          <dt className="row-start-2 text-center text-xs text-muted-foreground sm:col-start-2 sm:text-left">
            {shortLabel ? (
              <>
                <span className="max-sm:sr-only">{label}</span>
                <span aria-hidden="true" className="sm:hidden">
                  {shortLabel}
                </span>
              </>
            ) : (
              label
            )}
          </dt>
          <dd className="flex items-center gap-1.5 text-lg font-semibold tabular-nums sm:col-span-2 sm:grid sm:grid-cols-subgrid sm:text-xl">
            <Icon aria-hidden="true" className={`size-4 sm:size-5 ${color}`} />
            {count}
          </dd>
        </div>
      ))}
    </dl>
  );
}
