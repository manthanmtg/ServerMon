'use client';

import { useMemo, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { OperationLogViewer } from '@/components/operations/OperationLogViewer';
import { useSharedJsonPollingQuery } from '@/lib/polling/useSharedJsonPollingQuery';
import type { ServiceLogEntry } from '../../types';

interface ServiceLogPanelProps {
  serviceName: string;
}

const logTimestampFormatter = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  month: 'short',
  day: 'numeric',
});

function formatLogTimestamp(timestamp: string): string {
  return logTimestampFormatter.format(new Date(timestamp));
}

const serviceLogPriorities = new Set<ServiceLogEntry['priority']>([
  'emerg',
  'alert',
  'crit',
  'err',
  'warning',
  'notice',
  'info',
  'debug',
]);

function isServiceLogEntry(entry: unknown): entry is ServiceLogEntry {
  if (!entry || typeof entry !== 'object') return false;

  const candidate = entry as Record<string, unknown>;

  return (
    typeof candidate.timestamp === 'string' &&
    !Number.isNaN(Date.parse(candidate.timestamp)) &&
    typeof candidate.priority === 'string' &&
    serviceLogPriorities.has(candidate.priority as ServiceLogEntry['priority']) &&
    typeof candidate.message === 'string' &&
    typeof candidate.unit === 'string'
  );
}

function parseServiceLogEntries(data: unknown): ServiceLogEntry[] {
  if (!data || typeof data !== 'object') return [];

  const logs = (data as { logs?: unknown }).logs;

  return Array.isArray(logs) ? logs.filter(isServiceLogEntry) : [];
}

export function ServiceLogPanel({ serviceName }: ServiceLogPanelProps) {
  const [follow, setFollow] = useState(true);
  const url = `/api/modules/services/${encodeURIComponent(serviceName)}/logs?lines=30`;
  const { data, loading, error, refresh } = useSharedJsonPollingQuery<unknown>({
    key: `services:logs:${serviceName}:30`,
    url,
    intervalMs: 5_000,
    staleTimeMs: 0,
    enabled: follow,
  });
  const logs = useMemo(() => (data === undefined ? null : parseServiceLogEntries(data)), [data]);
  const output = useMemo(
    () =>
      (logs ?? [])
        .map(
          (entry) =>
            `[${formatLogTimestamp(entry.timestamp)}] [${entry.priority.toUpperCase()}] [${entry.unit}] ${entry.message}`
        )
        .join('\n'),
    [logs]
  );
  const loadError = error ? 'Unable to load service logs.' : null;

  if (loadError && logs === null) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive"
      >
        <p className="mb-2">{loadError}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void refresh()}
          className="min-h-[44px]"
        >
          Retry
        </Button>
      </div>
    );
  }

  if (loading) {
    return (
      <div role="status" className="flex items-center justify-center py-4">
        <span className="sr-only">Loading logs…</span>
        <LoaderCircle className="h-4 w-4 animate-spin text-muted-foreground motion-reduce:animate-none" />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <OperationLogViewer
        output={output}
        status="running"
        label={`${serviceName} service logs`}
        follow={follow}
        onFollowChange={setFollow}
        error={loadError}
        emptyMessage="No logs available."
        downloadableFilename={`${serviceName}.log`}
        maxHeightClassName="max-h-[240px]"
      />
      {loadError && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-11"
          onClick={() => void refresh()}
        >
          Retry
        </Button>
      )}
    </div>
  );
}
