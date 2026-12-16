import { formatBytes } from '@/lib/utils';
import type { DockerSnapshot } from '../../types';

export function DiskUsage({ disk }: { disk: DockerSnapshot['diskUsage'] }) {
  const items = [
    { label: 'Images', bytes: disk.imagesBytes, color: 'bg-primary' },
    { label: 'Containers', bytes: disk.containersBytes, color: 'bg-success' },
    { label: 'Volumes', bytes: disk.volumesBytes, color: 'bg-warning' },
    { label: 'Build cache', bytes: disk.buildCacheBytes, color: 'bg-muted-foreground' },
  ];
  return (
    <section
      className="min-w-0 rounded-xl border border-border bg-card p-4"
      data-testid="docker-disk-chart"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">Docker disk usage</h3>
        <span className="text-sm font-medium tabular-nums">{formatBytes(disk.totalBytes)}</span>
      </div>
      <div aria-hidden="true" className="my-4 flex h-2 overflow-hidden rounded-full bg-muted">
        {items.map((item) => (
          <div
            key={item.label}
            className={item.color}
            style={{ width: disk.totalBytes ? (item.bytes / disk.totalBytes) * 100 + '%' : 0 }}
          />
        ))}
      </div>
      <dl className="space-y-2 text-sm">
        {items.map((item) => (
          <div className="flex items-center justify-between" key={item.label}>
            <dt className="flex items-center gap-2 text-muted-foreground">
              <span className={`size-2 rounded-sm ${item.color}`} />
              {item.label}
            </dt>
            <dd className="tabular-nums">{formatBytes(item.bytes)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function ResourceCharts({ topContainers }: { topContainers: DockerSnapshot['containers'] }) {
  const cpuMax = Math.max(100, ...topContainers.map((c) => c.cpuPercent));
  return (
    <section
      data-testid="docker-resource-chart"
      className="rounded-xl border border-border bg-card p-4"
    >
      <h3 className="mb-3 font-semibold">Top containers by CPU</h3>
      <div className="grid grid-cols-[minmax(0,1.2fr)_1fr_1fr] items-center gap-x-3 gap-y-3 text-sm tabular-nums">
        <span className="text-xs text-muted-foreground">Container</span>
        <span className="text-right text-xs text-muted-foreground">CPU</span>
        <span className="text-right text-xs text-muted-foreground">Memory</span>
        {topContainers.map((c) => (
          <div key={c.id} className="contents">
            <span className="[overflow-wrap:anywhere]">{c.name}</span>
            {[
              { value: c.cpuPercent, max: cpuMax, color: 'bg-primary' },
              { value: c.memoryPercent, max: 100, color: 'bg-success' },
            ].map(({ value, max, color }) => (
              <div key={color} className="flex items-center justify-end gap-2">
                <div className="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-muted sm:block">
                  <div
                    className={`h-full ${color}`}
                    style={{ width: Math.min(100, (value / max) * 100) + '%' }}
                  />
                </div>
                <span className="w-16 text-right">{value.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
