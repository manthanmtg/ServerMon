'use client';
import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';

interface MetricsSample {
  timestamp: string;
  cpuLoad: number;
  ramUsed: number;
  ramUsedFormatted: string;
}

interface RawEvent {
  _id: string;
  createdAt: string;
  eventType: string;
  metadata?: Record<string, unknown>;
}

interface ChartPayloadEntry {
  color?: string;
  name?: string;
  value?: number;
  payload: MetricsSample;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: ChartPayloadEntry[];
  label?: string;
}

const sampleTimeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

function formatSampleTime(createdAt: string): string {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime())
    ? date.toLocaleTimeString()
    : sampleTimeFormatter.format(date);
}

const CHART_MARGIN = { top: 4, right: 4, left: 0, bottom: 0 };
const AXIS_TICK = { fontSize: 10, fill: 'var(--muted-foreground)' };
const formatCpuTick = (val: number) => `${val}%`;
const formatRamTick = (val: number) => formatBytes(val, 0);

function formatBytes(bytes: number, decimals = 2) {
  if (!+bytes) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB', 'ZiB', 'YiB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

export function toSamples(events: RawEvent[]): MetricsSample[] {
  const samples: MetricsSample[] = [];
  for (const ev of events) {
    const md = (ev.metadata ?? {}) as Record<string, unknown>;
    const cpuLoad = typeof md.cpuLoad === 'number' ? md.cpuLoad : undefined;
    const ramUsed = typeof md.ramUsed === 'number' ? md.ramUsed : undefined;
    if (cpuLoad === undefined && ramUsed === undefined) continue;
    samples.push({
      timestamp: formatSampleTime(ev.createdAt),
      cpuLoad: cpuLoad !== undefined ? Number(cpuLoad.toFixed(2)) : 0,
      ramUsed: ramUsed ?? 0,
      ramUsedFormatted: ramUsed !== undefined ? formatBytes(ramUsed) : '0 Bytes',
    });
  }
  return samples.reverse();
}

function samplesEqual(left: MetricsSample[], right: MetricsSample[]): boolean {
  if (left.length !== right.length) return false;

  return left.every((sample, index) => {
    const other = right[index];
    return (
      sample.timestamp === other.timestamp &&
      sample.cpuLoad === other.cpuLoad &&
      sample.ramUsed === other.ramUsed &&
      sample.ramUsedFormatted === other.ramUsedFormatted
    );
  });
}

const CustomTooltip = ({ active, payload, label }: CustomTooltipProps) => {
  if (active && payload && payload.length) {
    return (
      <div className="bg-popover border border-border p-3 rounded-lg shadow-lg">
        <p className="text-sm font-medium mb-1">{label}</p>
        {payload.map((entry, index) => (
          <p key={index} className="text-sm" style={{ color: entry.color }}>
            {entry.name}:{' '}
            {entry.name === 'RAM' ? entry.payload.ramUsedFormatted : `${entry.value}%`}
          </p>
        ))}
      </div>
    );
  }
  return null;
};

export function NodeHardwareCharts({ nodeId }: { nodeId: string }) {
  const [samples, setSamples] = useState<MetricsSample[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(
          `/api/fleet/logs?nodeId=${encodeURIComponent(nodeId)}&eventType=metrics_sample&limit=100`
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;
        const nextSamples = toSamples(data.events ?? []);
        setSamples((current) =>
          current !== null && samplesEqual(current, nextSamples) ? current : nextSamples
        );
        setError(null);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    };
    load();
    const iv = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
  }, [nodeId]);

  if (!samples)
    return (
      <div className="flex justify-center py-12">
        <Spinner />
      </div>
    );

  return (
    <div className="grid md:grid-cols-2 gap-4">
      <Card>
        <CardHeader>
          <CardTitle>CPU load</CardTitle>
        </CardHeader>
        <CardContent>
          {error && (
            <div
              role="alert"
              className="rounded border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive mb-2"
            >
              {error}
            </div>
          )}
          {samples.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">No metrics yet.</p>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={samples} margin={CHART_MARGIN}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.5} />
                  <XAxis dataKey="timestamp" tick={AXIS_TICK} />
                  <YAxis tickFormatter={formatCpuTick} tick={AXIS_TICK} />
                  <Tooltip content={<CustomTooltip />} />
                  <Legend />
                  <Line
                    type="monotone"
                    dataKey="cpuLoad"
                    stroke="var(--primary)"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                    name="CPU"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>RAM used</CardTitle>
        </CardHeader>
        <CardContent>
          {samples.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">No metrics yet.</p>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={samples} margin={CHART_MARGIN}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.5} />
                  <XAxis dataKey="timestamp" tick={AXIS_TICK} />
                  <YAxis tickFormatter={formatRamTick} tick={AXIS_TICK} />
                  <Tooltip content={<CustomTooltip />} />
                  <Legend />
                  <Line
                    type="monotone"
                    dataKey="ramUsed"
                    stroke="var(--primary)"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                    name="RAM"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
