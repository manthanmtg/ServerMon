import { memo, useMemo } from 'react';
import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatBytes } from '@/lib/utils';
import type { NetworkSnapshot, NetworkStats } from '../../types';

function rate(value: number) {
  if (value < 0 || !Number.isFinite(value)) return '—';
  return `${formatBytes(Math.round(value))}/s`;
}

function totals(stats: Pick<NetworkStats, 'rx_sec' | 'tx_sec' | 'iface'>[], selected: string) {
  let received = 0;
  let sent = 0;
  let hasReceived = false;
  let hasSent = false;
  for (const stat of stats) {
    if (selected !== 'all' && stat.iface !== selected) continue;
    if (stat.rx_sec >= 0) {
      received += stat.rx_sec;
      hasReceived = true;
    }
    if (stat.tx_sec >= 0) {
      sent += stat.tx_sec;
      hasSent = true;
    }
  }
  return { received: hasReceived ? received : null, sent: hasSent ? sent : null };
}

const SAMPLE_TIME_FORMATTER = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function linkSpeed(mbps: number) {
  return mbps >= 1000 ? `${mbps / 1000} Gbps` : `${mbps} Mbps`;
}

export const TrafficOverview = memo(function TrafficOverview({
  snapshot,
  selected,
}: {
  snapshot: NetworkSnapshot;
  selected: string;
}) {
  const current = useMemo(() => totals(snapshot.stats, selected), [snapshot.stats, selected]);
  const { data, hasHistory } = useMemo(() => {
    let validPoints = 0;
    const points = [];
    for (const entry of snapshot.history) {
      const point = totals(entry.stats, selected);
      if (point.received !== null || point.sent !== null) validPoints += 1;
      const timestampDate = new Date(entry.timestamp);
      points.push({
        time: Number.isNaN(timestampDate.getTime())
          ? timestampDate.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })
          : SAMPLE_TIME_FORMATTER.format(timestampDate),
        ...point,
      });
    }
    return { data: points, hasHistory: validPoints >= 2 };
  }, [snapshot.history, selected]);
  const interfaces = useMemo(
    () => snapshot.interfaces.filter((item) => selected === 'all' || item.iface === selected),
    [snapshot.interfaces, selected]
  );
  const statsByInterface = useMemo(
    () => new Map(snapshot.stats.map((s) => [s.iface, s])),
    [snapshot.stats]
  );
  return (
    <div className="grid gap-4 @min-[56rem]:grid-cols-[minmax(0,1.8fr)_minmax(21rem,1fr)]">
      <section className="min-w-0 rounded-xl border border-border bg-card p-4 text-card-foreground">
        <h2 className="font-semibold">Bandwidth</h2>
        <dl className="my-3 grid grid-cols-2 gap-3 tabular-nums">
          <div>
            <dt className="flex items-center gap-1 text-xs text-muted-foreground">
              <ArrowDown className="size-4 text-success" />
              Received
            </dt>
            <dd className="text-lg font-semibold tracking-tight @min-[30rem]:text-2xl">
              {current.received === null ? '—' : rate(current.received)}
            </dd>
          </div>
          <div>
            <dt className="flex items-center gap-1 text-xs text-muted-foreground">
              <ArrowUp className="size-4 text-primary" />
              Sent
            </dt>
            <dd className="text-lg font-semibold tracking-tight @min-[30rem]:text-2xl">
              {current.sent === null ? '—' : rate(current.sent)}
            </dd>
          </div>
        </dl>
        {hasHistory ? (
          <div className="h-40 @min-[36rem]:h-48">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} strokeDasharray="3 4" />
                <XAxis
                  dataKey="time"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                  minTickGap={30}
                  interval="preserveStartEnd"
                />
                <YAxis
                  width={84}
                  tickFormatter={(value: number) => rate(value).replace(' ', '\u00a0')}
                  tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(v) => rate(Number(v))}
                  contentStyle={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Area
                  dataKey="received"
                  name="Received"
                  stroke="var(--success)"
                  fill="var(--success)"
                  fillOpacity={0.1}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
                <Area
                  dataKey="sent"
                  name="Sent"
                  stroke="var(--primary)"
                  fill="var(--primary)"
                  fillOpacity={0.08}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="border-t border-border pt-3 text-sm text-muted-foreground">
            Waiting for bandwidth samples…
          </p>
        )}
      </section>

      <section className="min-w-0 rounded-xl border border-border bg-card text-card-foreground">
        <h2 className="flex items-center justify-between px-4 pt-4 font-semibold">
          Interfaces
          <span className="text-xs font-normal text-muted-foreground">
            {interfaces.length} shown
          </span>
        </h2>
        <div className="max-h-80 divide-y divide-border overflow-auto px-4">
          {!interfaces.length && (
            <p className="py-4 text-sm text-muted-foreground">No interfaces available</p>
          )}
          {interfaces.map((item) => {
            const stats = statsByInterface.get(item.iface);
            const issues = stats
              ? stats.rx_errors + stats.tx_errors + stats.rx_dropped + stats.tx_dropped
              : 0;
            return (
              <details key={item.iface} className="group py-1">
                <summary className="cursor-pointer list-none py-2 text-sm [&::-webkit-details-marker]:hidden">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium wrap-anywhere">{item.iface}</span>
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span
                        className={`size-2 rounded-full ${item.operstate === 'up' ? 'bg-success' : item.operstate === 'down' ? 'bg-destructive' : 'bg-muted-foreground'}`}
                      />
                      {item.operstate.toUpperCase()}
                      <ChevronDown className="size-4 group-open:rotate-180" />
                    </span>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground wrap-anywhere">
                    {item.ip4 || item.ip6 || 'No address'}
                  </span>
                  <div className="mt-1 grid grid-cols-2 gap-2 text-xs tabular-nums">
                    <span className="flex items-center gap-1">
                      <ArrowDown className="size-3.5 text-success" />
                      <span className="sr-only">Received</span>
                      {stats ? rate(stats.rx_sec) : '—'}
                    </span>
                    <span className="flex items-center gap-1">
                      <ArrowUp className="size-3.5 text-primary" />
                      <span className="sr-only">Sent</span>
                      {stats ? rate(stats.tx_sec) : '—'}
                    </span>
                  </div>
                  {issues > 0 && (
                    <p className="mt-1 text-xs text-warning">
                      {issues.toLocaleString()} errors or drops
                    </p>
                  )}
                </summary>
                <dl className="space-y-1 pb-2 text-xs tabular-nums">
                  {[
                    ['Link speed', item.speed > 0 ? linkSpeed(item.speed) : 'Unknown'],
                    ['MTU', item.mtu],
                    ['Packets received', stats?.rx_packets],
                    ['Packets sent', stats?.tx_packets],
                    ['Errors', stats ? stats.rx_errors + stats.tx_errors : null],
                    ['Dropped', stats ? stats.rx_dropped + stats.tx_dropped : null],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd>{value?.toLocaleString() ?? '—'}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            );
          })}
        </div>
      </section>
    </div>
  );
});
