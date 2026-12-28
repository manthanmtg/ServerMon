'use client';

import { memo } from 'react';
import { Badge } from '@/components/ui/badge';
import { OperationLogViewer } from '@/components/operations/OperationLogViewer';

export interface AgentUpdateLogEvent {
  _id: string;
  createdAt?: string;
  service?: string;
  level: string;
  eventType: string;
  message: string;
  metadata?: { commandId?: unknown };
}

export const AgentUpdateLogsPanel = memo(function AgentUpdateLogsPanel({
  logs,
  error,
  polling,
}: {
  logs: AgentUpdateLogEvent[];
  error: string | null;
  polling: boolean;
}) {
  const lastEvent = logs.at(-1);
  const status = polling
    ? 'running'
    : lastEvent?.eventType === 'agent.update.succeeded'
      ? 'succeeded'
      : lastEvent?.eventType === 'agent.update.failed'
        ? 'failed'
        : 'queued';
  const output = logs
    .map((event) => {
      const time = event.createdAt ? new Date(event.createdAt).toLocaleTimeString() : '--:--:--';
      return `[${time}] [${event.level.toUpperCase()}] ${event.eventType}\n${event.message}`;
    })
    .join('\n');

  return (
    <div className="rounded-lg border border-border bg-muted/20">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="text-sm font-medium">Agent update logs</div>
        <Badge variant={polling ? 'default' : 'outline'}>{polling ? 'running' : 'complete'}</Badge>
      </div>
      <div className="p-3">
        <OperationLogViewer
          output={output}
          status={status}
          label="Agent update output"
          error={error}
          emptyMessage="Waiting for agent output..."
          downloadableFilename="agent-update.log"
          maxHeightClassName="max-h-72"
        />
      </div>
    </div>
  );
});
