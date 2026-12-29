'use client';

import { memo, useMemo, useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Event } from '@/lib/llm/contract';
import { Select, time } from './shared';

const EMPTY_SAMPLES: Event[] = [];
const HOST_METRICS = new Set(['gpu', 'temp', 'cpu', 'ram']);
const CHART_MARGIN = { left: 0, right: 8, top: 12 };
const Y_AXIS_TICK = { fontSize: 11, fill: 'var(--muted-foreground)' };
const TOOLTIP_CONTENT_STYLE = {
  background: 'var(--card)',
  borderColor: 'var(--border)',
  borderRadius: 12,
};
const BASE_METRIC_ITEMS: [string, string][] = [
  ['duration', 'Duration · ms'],
  ['ttft', 'First token · ms'],
  ['speed', 'Tokens / s'],
];
const ALL_METRIC_ITEMS: [string, string][] = [
  ...BASE_METRIC_ITEMS,
  ['cpu', 'CPU · %'],
  ['ram', 'RAM · %'],
  ['gpu', 'GPU · %'],
  ['temp', 'GPU · °C'],
];

export const Trend = memo(function Trend({
  events,
  samples = EMPTY_SAMPLES,
}: {
  events: Event[];
  samples?: Event[];
}) {
  const [metric, set] = useState('duration');
  const source = HOST_METRICS.has(metric) ? samples : events;
  const { points, hasValues } = useMemo(() => {
    const count = Math.min(source.length, 120);
    const nextPoints: { time: string; value: number | undefined | null }[] = [];
    let anyValue = false;
    for (let index = count - 1; index >= 0; index -= 1) {
      const e = source[index];
      const h = e.hardware;
      let value: number | undefined | null;
      switch (metric) {
        case 'duration':
          value = e.duration;
          break;
        case 'speed':
          value = e.speed;
          break;
        case 'ttft':
          value = e.ttft;
          break;
        case 'ram':
          value = h?.ram && h.available != null ? ((h.ram - h.available) * 100) / h.ram : null;
          break;
        case 'gpu':
          value = h?.gpu;
          break;
        case 'cpu':
          value = h?.cpu;
          break;
        case 'temp':
          value = h?.temp;
          break;
      }
      if (value != null) anyValue = true;
      nextPoints.push({ time: time(e.at), value });
    }
    return { points: nextPoints, hasValues: anyValue };
  }, [source, metric]);
  const items = samples.length ? ALL_METRIC_ITEMS : BASE_METRIC_ITEMS;
  return (
    <>
      <div className="ll-row">
        <small>Last {points.length} observations · chronological</small>
        <div className="ll-actions">
          <Select label="Chart metric" value={metric} onChange={set} items={items} />
        </div>
      </div>
      {hasValues ? (
        <div className="h-44">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={CHART_MARGIN}>
              <XAxis dataKey="time" hide />
              <YAxis width={45} tick={Y_AXIS_TICK} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={TOOLTIP_CONTENT_STYLE} />
              <Area
                dataKey="value"
                name={metric}
                type="linear"
                stroke="var(--primary)"
                fill="var(--primary)"
                fillOpacity={0.12}
                strokeWidth={2}
                dot={points.length < 10}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="py-8 text-center">
          <p>No measurements in this range</p>
        </div>
      )}
    </>
  );
});
