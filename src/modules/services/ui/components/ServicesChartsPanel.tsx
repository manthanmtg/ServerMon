'use client';

import { useMemo } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card } from '@/components/ui/card';
import { formatBytes } from '@/lib/utils';
import type { ServicesSnapshot, ServiceUnit } from '../../types';

const colors = [
  'var(--primary)',
  'var(--success)',
  'var(--warning)',
  'var(--destructive)',
  'var(--muted-foreground)',
];

const sampleTimeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

function formatSampleTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? date.toLocaleTimeString()
    : sampleTimeFormatter.format(date);
}

const AXIS_TICK = { fill: 'var(--muted-foreground)', fontSize: 11 };
const TOOLTIP_CONTENT_STYLE = {
  background: 'var(--card)',
  border: '1px solid var(--border)',
  maxWidth: 'min(60vw,22rem)',
  fontSize: 12,
};
const TOOLTIP_ITEM_STYLE = { whiteSpace: 'normal', overflowWrap: 'anywhere' } as const;
const formatTooltipValue = (value: unknown) => `${Number(value).toFixed(1)}%`;

function Ranking({
  services,
  metric,
}: {
  services: ServiceUnit[];
  metric: 'cpuPercent' | 'memoryBytes';
}) {
  const cpu = metric === 'cpuPercent';
  const top = useMemo(
    () =>
      services
        .filter((service) => service[metric] > 0)
        .sort((a, b) => b[metric] - a[metric])
        .slice(0, 10),
    [services, metric]
  );
  return (
    <Card className="min-w-0 space-y-3 p-4">
      <h3 className="text-sm font-semibold">Top services by {cpu ? 'CPU' : 'memory'}</h3>
      {top.length === 0 ? (
        <p className="text-sm text-muted-foreground">No usage reported.</p>
      ) : (
        <ol className="space-y-3">
          {top.map((service) => (
            <li key={service.name} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="min-w-0 wrap-anywhere">{service.name}</span>
                <span className="shrink-0 font-medium tabular-nums">
                  {cpu ? `${service.cpuPercent.toFixed(1)}%` : formatBytes(service.memoryBytes)}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div
                  className={cpu ? 'h-full bg-primary' : 'h-full bg-success'}
                  style={{ width: `${(service[metric] / top[0][metric]) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export function ServicesChartsPanel({ snapshot }: { snapshot: ServicesSnapshot }) {
  const { services, history, summary } = snapshot;
  const states = useMemo(() => {
    const items = [
      { label: 'Running', value: summary.running, color: 'bg-success' },
      { label: 'Exited', value: summary.exited, color: 'bg-muted-foreground' },
      { label: 'Failed', value: summary.failed, color: 'bg-destructive' },
      { label: 'Inactive', value: summary.inactive, color: 'bg-warning' },
    ];
    const other = summary.total - items.reduce((sum, state) => sum + state.value, 0);
    if (other > 0) items.push({ label: 'Other', value: other, color: 'bg-primary' });
    return items;
  }, [summary]);

  // Track each unit across samples even when the busiest services swap places.
  const names = useMemo(
    () =>
      history
        .at(-1)
        ?.services.slice(0, 5)
        .map((service) => service.name) ?? [],
    [history]
  );
  const points = useMemo(
    () =>
      history.map((sample) => {
        const values = new Map(sample.services.map((s) => [s.name, s.cpuPercent]));
        const point: Record<string, string | number | undefined> = {
          time: formatSampleTime(sample.timestamp),
        };
        for (let index = 0; index < names.length; index += 1) {
          point[`cpu${index}`] = values.get(names[index]);
        }
        return point;
      }),
    [history, names]
  );
  return (
    <>
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">Service state distribution</h3>
          <p className="text-xs text-muted-foreground">
            {summary.enabled} enabled · {summary.disabled} disabled
          </p>
        </div>
        <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-full bg-muted">
          {states.map((state) => (
            <div key={state.label} className={state.color} style={{ flexGrow: state.value }} />
          ))}
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
          {states.map((state) => (
            <li key={state.label} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`size-2 rounded-full ${state.color}`} />
              {state.label} <strong>{state.value}</strong>
            </li>
          ))}
        </ul>
      </Card>
      <div className="grid gap-3 @min-[38rem]:grid-cols-2">
        <Ranking services={services} metric="cpuPercent" />
        <Ranking services={services} metric="memoryBytes" />
      </div>
      <Card className="min-w-0 space-y-3 p-4">
        <h3 className="text-sm font-semibold">CPU usage over time</h3>
        {points.length < 2 || !names.length ? (
          <p className="text-sm text-muted-foreground">Waiting for CPU history.</p>
        ) : (
          <>
            <div className="h-52 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="time" tick={AXIS_TICK} minTickGap={16} />
                  <YAxis unit="%" width={43} tick={AXIS_TICK} />
                  <Tooltip
                    formatter={formatTooltipValue}
                    contentStyle={TOOLTIP_CONTENT_STYLE}
                    itemStyle={TOOLTIP_ITEM_STYLE}
                  />
                  {names.map((name, index) => (
                    <Line
                      key={name}
                      dataKey={`cpu${index}`}
                      name={name}
                      stroke={colors[index]}
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
              {names.map((name, index) => (
                <li key={name} className="flex min-w-0 items-center gap-2 wrap-anywhere">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: colors[index] }}
                  />
                  {name}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </>
  );
}
