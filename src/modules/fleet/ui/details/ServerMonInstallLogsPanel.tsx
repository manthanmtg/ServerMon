'use client';

import { memo, useMemo } from 'react';
import { Badge } from '@/components/ui/badge';
import { OperationLogViewer } from '@/components/operations/OperationLogViewer';

const logTimeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

function formatLogTime(createdAt?: string): string {
  if (!createdAt) return '--:--:--';
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? date.toLocaleTimeString() : logTimeFormatter.format(date);
}

export interface InstallLogEvent {
  _id: string;
  createdAt?: string;
  service?: string;
  level: string;
  eventType: string;
  message: string;
  metadata?: { commandId?: unknown };
}

export function shouldReplaceInstallLogs(
  current: InstallLogEvent[],
  next: InstallLogEvent[]
): boolean {
  if (current.length !== next.length) return true;
  return current.some((event, index) => {
    const nextEvent = next[index];
    return (
      event._id !== nextEvent._id ||
      event.createdAt !== nextEvent.createdAt ||
      event.service !== nextEvent.service ||
      event.level !== nextEvent.level ||
      event.eventType !== nextEvent.eventType ||
      event.message !== nextEvent.message ||
      event.metadata?.commandId !== nextEvent.metadata?.commandId
    );
  });
}

export interface ServerMonInstallLogsPanelProps {
  logs: InstallLogEvent[];
  error: string | null;
  polling: boolean;
}

export const ServerMonInstallLogsPanel = memo(function ServerMonInstallLogsPanel({
  logs,
  error,
  polling,
}: ServerMonInstallLogsPanelProps) {
  const lastEvent = logs.at(-1);
  const status = polling
    ? 'running'
    : lastEvent?.eventType === 'servermon.install.succeeded'
      ? 'succeeded'
      : lastEvent?.eventType === 'servermon.install.failed'
        ? 'failed'
        : 'queued';
  const output = useMemo(
    () =>
      logs
        .map((event) => {
          const time = formatLogTime(event.createdAt);
          return `[${time}] [${event.level.toUpperCase()}] ${event.eventType}\n${event.message}`;
        })
        .join('\n'),
    [logs]
  );

  return (
    <div className="rounded-lg border border-border bg-muted/20">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="text-sm font-medium">Install logs</div>
        <Badge variant={polling ? 'default' : 'outline'}>{polling ? 'running' : 'complete'}</Badge>
      </div>
      <div className="p-3">
        <OperationLogViewer
          output={output}
          status={status}
          label="ServerMon install output"
          error={error}
          emptyMessage="Waiting for agent output..."
          downloadableFilename="servermon-install.log"
          maxHeightClassName="max-h-72"
        />
      </div>
    </div>
  );
});
