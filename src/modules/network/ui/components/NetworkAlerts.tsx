import { AlertTriangle } from 'lucide-react';
import { cn, relativeTime } from '@/lib/utils';
import type { NetworkSnapshot } from '../../types';

export function NetworkAlerts({ alerts }: { alerts: NetworkSnapshot['alerts'] }) {
  if (!alerts.length) return null;
  return (
    <section aria-label="Network alerts" className="space-y-2">
      {alerts.map((alert) => (
        <div
          key={alert.id}
          className={cn(
            'p-3 rounded-xl border flex gap-3 wrap-anywhere',
            alert.severity === 'critical'
              ? 'bg-destructive/5 border-destructive/20'
              : 'bg-warning/5 border-warning/20'
          )}
        >
          <AlertTriangle
            className={cn(
              'h-5 w-5 shrink-0',
              alert.severity === 'critical' ? 'text-destructive' : 'text-warning'
            )}
          />
          <div>
            <p className="font-semibold text-sm">{alert.title}</p>
            <p className="text-xs text-muted-foreground">{alert.message}</p>
            <p className="text-xs mt-1 text-muted-foreground">
              {alert.source} • {relativeTime(alert.lastSeenAt)}
            </p>
          </div>
        </div>
      ))}
    </section>
  );
}
