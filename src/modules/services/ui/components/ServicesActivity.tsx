import { AlertTriangle, Timer } from 'lucide-react';
import { Inventory } from '@/components/modules/Inventory';
import { Badge } from '@/components/ui/badge';
import { relativeTime } from '@/lib/utils';
import type { ServiceAlertSummary, ServiceTimerInfo } from '../../types';

function runTime(value: string, upcoming = false) {
  if (!value || value === '-' || value === 'n/a') return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const remaining =
    seconds <= 0
      ? 'Overdue'
      : seconds < 60
        ? 'In under a minute'
        : seconds < 3600
          ? `In ${Math.floor(seconds / 60)}m`
          : seconds < 86400
            ? `In ${Math.floor(seconds / 3600)}h`
            : `In ${Math.floor(seconds / 86400)}d`;
  return (
    <time dateTime={date.toISOString()}>
      {upcoming ? remaining : relativeTime(value)}
      <span className="block font-normal text-muted-foreground">{date.toLocaleString()}</span>
    </time>
  );
}

export function ServicesTimersPanel({ timers }: { timers: ServiceTimerInfo[] }) {
  return (
    <Inventory
      title="Systemd timers"
      icon={<Timer className="size-4 text-primary" />}
      columns={['Timer', 'Activates', 'Next run', 'Last run']}
      emptyMessage="No timers reported by this host."
      rows={timers.map((timer) => [
        timer.name,
        timer.activates || '—',
        runTime(timer.nextRun, true),
        runTime(timer.lastRun),
      ])}
    />
  );
}

export function ServicesAlertsPanel({ alerts }: { alerts: ServiceAlertSummary[] }) {
  return (
    <Inventory
      title="Active alerts"
      icon={<AlertTriangle className="size-4 text-warning" />}
      columns={['Severity', 'Service', 'Alert', 'First seen', 'Last seen']}
      emptyMessage="No active alerts."
      rows={alerts.map((alert) => [
        <Badge key="severity" variant={alert.severity === 'critical' ? 'destructive' : 'warning'}>
          {alert.severity}
        </Badge>,
        alert.service,
        <span key="alert">
          {alert.title}
          <span className="block font-normal text-muted-foreground">{alert.message}</span>
        </span>,
        relativeTime(alert.firstSeenAt),
        relativeTime(alert.lastSeenAt),
      ])}
    />
  );
}
