'use client';

import { useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Event } from '@/lib/llm/contract';
import { Select, time } from './shared';

export function Trend({ events, samples = [] }: { events: Event[]; samples?: Event[] }) {
  const [metric, set] = useState('duration');
  const hosts = ['gpu', 'temp', 'cpu', 'ram'].includes(metric);
  const points = (hosts ? samples : events)
    .slice(0, 120)
    .reverse()
    .map((e) => {
      const h = e.hardware;
      const values: Record<string, number | undefined | null> = {
        duration: e.duration,
        speed: e.speed,
        ttft: e.ttft,
        ram: h?.ram && h.available != null ? ((h.ram - h.available) * 100) / h.ram : null,
        gpu: h?.gpu,
        cpu: h?.cpu,
        temp: h?.temp,
      };
      return { time: time(e.at), value: values[metric] };
    });
  return (
    <>
      <div className="ll-row">
        <small>Last {points.length} observations · chronological</small>
        <div className="ll-actions">
          <Select
            label="Chart metric"
            value={metric}
            onChange={set}
            items={[
              ['duration', 'Duration · ms'],
              ['ttft', 'First token · ms'],
              ['speed', 'Tokens / s'],
              ...(samples.length
                ? ([
                    ['cpu', 'CPU · %'],
                    ['ram', 'RAM · %'],
                    ['gpu', 'GPU · %'],
                    ['temp', 'GPU · °C'],
                  ] as [string, string][])
                : []),
            ]}
          />
        </div>
      </div>
      {points.some((x) => x.value != null) ? (
        <div className="h-44">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ left: 0, right: 8, top: 12 }}>
              <XAxis dataKey="time" hide />
              <YAxis
                width={45}
                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  background: 'var(--card)',
                  borderColor: 'var(--border)',
                  borderRadius: 12,
                }}
              />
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
}
