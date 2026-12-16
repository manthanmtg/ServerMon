import { relativeTime } from '@/lib/utils';
import type { DockerSnapshot } from '../../types';
import { DiskUsage } from './ResourceCharts';

export function DockerSidebar({ snapshot }: { snapshot: DockerSnapshot }) {
  const { daemon, events, alerts } = snapshot;
  return (
    <div className="grid gap-4 @min-[42rem]:grid-cols-2">
      <DiskUsage disk={snapshot.diskUsage} />
      <section data-testid="docker-sidebar" className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 font-semibold">Daemon profile</h3>
        <dl className="space-y-2 text-sm">
          {[
            ['Version', daemon.serverVersion],
            ['API version', daemon.apiVersion],
            ['Storage driver', daemon.storageDriver],
            ['Operating system', daemon.operatingSystem],
            ['Architecture', daemon.architecture],
          ].map(([key, value]) => (
            <div key={key} className="flex justify-between gap-4">
              <dt className="shrink-0 text-muted-foreground">{key}</dt>
              <dd className="text-right [overflow-wrap:anywhere]">{value || '—'}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="rounded-xl border border-border bg-card p-4" data-testid="docker-alerts">
        <h3 className="mb-2 font-semibold">Alerts</h3>
        <ul className="max-h-56 divide-y divide-border overflow-auto text-sm">
          {alerts.map((alert) => (
            <li key={alert.id} className="py-2 [overflow-wrap:anywhere]">
              <p className="font-medium">
                <span
                  className={alert.severity === 'critical' ? 'text-destructive' : 'text-warning'}
                >
                  {alert.severity}
                </span>{' '}
                · <span>{alert.title}</span>
              </p>
              <p>{alert.message}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {alert.source} · {relativeTime(alert.lastSeenAt)}
              </p>
            </li>
          ))}
        </ul>
        {!alerts.length && <p className="text-sm text-muted-foreground">No alerts reported.</p>}
      </section>
      <section className="rounded-xl border border-border bg-card p-4" data-testid="docker-events">
        <h3 className="mb-2 font-semibold">Recent events</h3>
        <ul className="max-h-56 divide-y divide-border overflow-auto text-sm">
          {events.map((event) => (
            <li key={event.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="font-medium">{event.actor}</p>
                <p className="text-xs text-muted-foreground">
                  {event.type} · {event.action}
                </p>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">
                {relativeTime(event.time)}
              </span>
            </li>
          ))}
        </ul>
        {!events.length && <p className="text-sm text-muted-foreground">No recent events.</p>}
      </section>
    </div>
  );
}
