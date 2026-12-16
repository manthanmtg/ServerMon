'use client';

import { ArrowDown, ArrowUp, ExternalLink, Gauge, History, Loader2, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { NetworkSpeedtestOverview, NetworkSpeedtestScheduleInterval } from '../../types';

export function formatMbps(value: number | undefined) {
  return typeof value === 'number' ? `${value.toFixed(2)} Mbps` : '-';
}

export function formatLatency(value: number | undefined) {
  return typeof value === 'number' ? `${value.toFixed(2)} ms` : '-';
}

export function formatSpeedtestDate(value: string | undefined) {
  if (!value) return '-';
  return new Date(value).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getSafeHttpUrl(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

const scheduleOptions: Array<{ value: NetworkSpeedtestScheduleInterval; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: '30m', label: 'Every 30 min' },
  { value: '1h', label: 'Every hour' },
  { value: '3h', label: 'Every 3 hours' },
  { value: '6h', label: 'Every 6 hours' },
  { value: '24h', label: 'Every day' },
];

interface SpeedtestCardProps {
  overview: NetworkSpeedtestOverview | null;
  historyCount: number;
  loading: boolean;
  running: boolean;
  scheduleSaving: boolean;
  onRun: () => void;
  onScheduleChange: (interval: NetworkSpeedtestScheduleInterval) => void;
  onOpenHistory: () => void;
}

export function SpeedtestCard({
  overview,
  historyCount,
  loading,
  running,
  scheduleSaving,
  onRun,
  onScheduleChange,
  onOpenHistory,
}: SpeedtestCardProps) {
  const latest = overview?.latest ?? null;
  const missingCli = latest?.error?.startsWith('speedtest command not found');
  const resultUrl = getSafeHttpUrl(latest?.resultUrl);

  return (
    <section className="rounded-xl border border-border bg-card p-4 text-card-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <Gauge className="size-4 text-primary" />
            Internet Speedtest
          </h2>
          <p role="status" className="mt-1 text-xs text-muted-foreground">
            {running
              ? 'Testing internet speed…'
              : loading
                ? 'Loading results…'
                : !overview
                  ? 'Results unavailable'
                  : latest
                    ? `${latest.status === 'failed' ? 'Failed' : 'Completed'} · ${formatSpeedtestDate(latest.finishedAt)} · ${latest.trigger}`
                    : 'No tests run yet'}
            {overview?.settings.nextRunAt &&
              ` · Next test ${formatSpeedtestDate(overview.settings.nextRunAt)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 @max-[42rem]:w-full">
          <label className="flex items-center justify-between gap-2 text-sm text-muted-foreground @max-[30rem]:w-full">
            Schedule
            <select
              className="h-11 rounded-lg border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-primary"
              value={overview?.settings.scheduleInterval ?? 'off'}
              disabled={loading || scheduleSaving || !overview}
              onChange={(event) =>
                onScheduleChange(event.target.value as NetworkSpeedtestScheduleInterval)
              }
            >
              {scheduleOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <Button
            className="min-h-11 @max-[30rem]:flex-1"
            variant="outline"
            onClick={onOpenHistory}
            disabled={!historyCount}
          >
            <History className="size-4" />
            History
          </Button>
          <Button
            className="min-h-11 @max-[30rem]:flex-1"
            onClick={onRun}
            disabled={running || loading}
          >
            {running && <Loader2 className="size-4 animate-spin" />}
            {running ? 'Running' : 'Run test'}
          </Button>
        </div>
      </div>
      {latest?.status === 'completed' && (
        <>
          <dl className="mt-4 grid gap-3 border-t border-border pt-3 @min-[26rem]:grid-cols-3">
            {[
              {
                name: 'Download',
                value: formatMbps(latest.downloadMbps),
                icon: ArrowDown,
                color: 'text-success',
              },
              {
                name: 'Upload',
                value: formatMbps(latest.uploadMbps),
                icon: ArrowUp,
                color: 'text-primary',
              },
              {
                name: latest.cli === 'cloudflare' ? 'HTTP latency' : 'Ping',
                value: formatLatency(latest.pingMs),
                icon: Zap,
                color: 'text-warning',
              },
            ].map(({ name, value, icon: Icon, color }) => (
              <div
                className="flex items-center justify-between gap-1 @min-[26rem]:block"
                key={name}
              >
                <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Icon className={`size-3.5 ${color}`} />
                  {name}
                </dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground wrap-anywhere">
            <span>{[latest.serverName, latest.serverLocation].filter(Boolean).join(' - ')}</span>
            {latest.isp && <span>{latest.isp}</span>}
            {resultUrl && (
              <a
                href={resultUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1 text-primary hover:underline"
              >
                Result
                <ExternalLink className="size-3.5" />
              </a>
            )}
          </div>
        </>
      )}
      {!running &&
        latest?.status === 'failed' &&
        latest.error &&
        (missingCli ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Run the test again. ServerMon now uses Cloudflare automatically if no speedtest command
            is available.
          </p>
        ) : (
          <p className="mt-2 text-sm text-destructive wrap-anywhere">{latest.error}</p>
        ))}
    </section>
  );
}
