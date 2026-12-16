import { AlertTriangle, CheckCircle2, Package } from 'lucide-react';
import type { UpdateSnapshot } from '../types';

export function UpdateStatusGrid({
  snapshot,
  stale,
}: {
  snapshot: UpdateSnapshot;
  stale: boolean;
}) {
  const { updates, counts, pendingRestart, restartRequiredBy } = snapshot;
  const categories = [
    { label: 'Security', count: counts.security },
    { label: 'Regular', count: counts.regular },
    { label: 'Language', count: counts.language },
    { label: 'Optional', count: counts.optional },
  ];
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="flex items-center gap-3">
        {updates.length || stale ? (
          <Package className="size-5 shrink-0 text-muted-foreground" />
        ) : (
          <CheckCircle2 className="size-5 shrink-0 text-success" />
        )}
        <div>
          <h2 className="font-semibold">
            {updates.length
              ? `${updates.length} update${updates.length === 1 ? '' : 's'} available`
              : stale
                ? 'No updates at the last successful check'
                : 'No updates found'}
          </h2>
          {updates.length > 0 && (
            <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {categories
                .filter((category) => category.count > 0)
                .map(({ label, count }) => (
                  <div key={label} className="flex gap-1.5">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd
                      className={
                        label === 'Security' ? 'font-semibold text-destructive' : 'font-medium'
                      }
                    >
                      {count}
                    </dd>
                  </div>
                ))}
            </dl>
          )}
        </div>
      </div>
      {pendingRestart ? (
        <div className="flex min-w-0 items-start gap-2 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          <div>
            <p className="font-medium">Reboot required</p>
            {restartRequiredBy?.length > 0 && (
              <p className="text-xs text-muted-foreground wrap-anywhere">
                Required by {restartRequiredBy.join(', ')}
              </p>
            )}
          </div>
        </div>
      ) : (
        <span className="text-sm text-muted-foreground">No reboot required</span>
      )}
    </div>
  );
}
