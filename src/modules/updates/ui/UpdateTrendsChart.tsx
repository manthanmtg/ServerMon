'use client';

import { memo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface UpdateTrendPoint {
  timestamp: string;
  count: number;
}

export interface UpdateTrendsChartProps {
  historyData: UpdateTrendPoint[];
}

const AXIS_TICK_STYLE = { fontSize: 11, fill: 'var(--muted-foreground)' };

const TOOLTIP_CONTENT_STYLE = {
  backgroundColor: 'var(--card)',
  borderRadius: 8,
  border: '1px solid var(--border)',
};

export const UpdateTrendsChart = memo(function UpdateTrendsChart({
  historyData,
}: UpdateTrendsChartProps) {
  if (historyData.length < 2 || !historyData.some((point) => point.count > 0)) {
    return null;
  }

  return (
    <section className="rounded-xl border border-border bg-card p-4 text-card-foreground">
      <h2 className="mb-3 font-semibold">Update trends</h2>
      <div className="h-40">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={historyData}>
            <CartesianGrid strokeDasharray="3 4" stroke="var(--border)" vertical={false} />
            <XAxis
              dataKey="timestamp"
              axisLine={false}
              tickLine={false}
              tick={AXIS_TICK_STYLE}
              minTickGap={20}
            />
            <YAxis
              width={36}
              allowDecimals={false}
              axisLine={false}
              tickLine={false}
              tick={AXIS_TICK_STYLE}
            />
            <Tooltip contentStyle={TOOLTIP_CONTENT_STYLE} />
            <Area
              dataKey="count"
              stroke="var(--primary)"
              fillOpacity={0.1}
              fill="var(--primary)"
              name="Packages updated"
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
});
