import type { AIRunnerRunDTO } from '../../types';
import { formatDateTime, formatDuration } from '../utils';

function formatDetailedDateTime(iso?: string): string {
  return formatDateTime(iso, { includeSeconds: true });
}

function formatTimingDelay(from?: string, to?: string): string {
  if (!from || !to) return '—';
  const delaySeconds = Math.max(
    0,
    Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000)
  );
  return delaySeconds === 0 ? '0s' : formatDuration(delaySeconds);
}

export function RunTimingPanel({ run }: { run: AIRunnerRunDTO }) {
  const timingRows = [
    ...(run.scheduleId || run.scheduledFor
      ? [
          {
            label: 'Ideal start time',
            value: formatDetailedDateTime(run.scheduledFor),
          },
          {
            label: 'Queue delay',
            value: formatTimingDelay(run.scheduledFor, run.queuedAt),
          },
        ]
      : []),
    {
      label: 'Queued at',
      value: formatDetailedDateTime(run.queuedAt),
    },
    {
      label: 'Dispatched at',
      value: formatDetailedDateTime(run.dispatchedAt),
    },
    {
      label: 'Dispatch delay',
      value: formatTimingDelay(run.queuedAt, run.dispatchedAt),
    },
    {
      label: 'Started at',
      value: formatDetailedDateTime(run.startedAt),
    },
    {
      label: 'Start delay',
      value: formatTimingDelay(run.queuedAt, run.startedAt),
    },
    {
      label: 'Finished',
      value: formatDetailedDateTime(run.finishedAt),
    },
    {
      label: 'Heartbeat',
      value: formatDetailedDateTime(run.heartbeatAt),
    },
    {
      label: 'Last output',
      value: formatDetailedDateTime(run.lastOutputAt),
    },
    {
      label: 'Last error',
      value: run.lastError || '—',
      className: 'whitespace-pre-wrap break-words',
    },
  ];

  return (
    <div className="rounded-xl border border-border/60 bg-background p-4 text-sm">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">Timing and state</p>
      <dl className="mt-3 space-y-3">
        {timingRows.map((row) => (
          <div key={row.label}>
            <dt className="text-xs text-muted-foreground">{row.label}</dt>
            <dd className={row.className}>{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
