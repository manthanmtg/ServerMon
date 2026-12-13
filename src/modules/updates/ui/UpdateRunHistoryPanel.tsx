'use client';

import { CheckCircle2, Loader2, ScrollText, Terminal, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { UpdateRunStatus } from '@/types/updates';

export function formatElapsed(startedAt: string, finishedAt?: string) {
  const start = new Date(startedAt).getTime();
  const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const secs = Math.floor((end - start) / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  return `${mins}m ${remSecs}s`;
}

interface UpdateRunHistoryPanelProps {
  runHistory: UpdateRunStatus[];
  message: string | null;
  selectedRunId?: string | null;
  onViewRun: (runId: string) => void;
}

export function UpdateRunHistoryPanel({
  runHistory,
  message,
  selectedRunId,
  onViewRun,
}: UpdateRunHistoryPanelProps) {
  return (
    <Card
      id="update-run-history"
      data-testid="update-run-history"
      className="animate-in slide-in-from-top-2 duration-300 border-border/50"
    >
      <CardHeader className="max-lg:p-3 lg:px-6 lg:py-4 border-b border-border/50">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ScrollText className="w-4 h-4 text-primary" />
            <CardTitle className="text-base font-bold">Update Run History</CardTitle>
          </div>
          <Badge variant="outline" className="text-[10px] uppercase text-muted-foreground">
            {runHistory.length} run{runHistory.length !== 1 ? 's' : ''}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {runHistory.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
            <Terminal className="w-8 h-8 mb-2 opacity-40" />
            <p className="text-sm">{message ?? 'No update runs recorded yet'}</p>
          </div>
        ) : (
          <div className="divide-y divide-border/20 lg:max-h-[300px] lg:overflow-auto">
            {runHistory.map((run) => (
              <button
                key={run.runId}
                className={cn(
                  'w-full flex items-center justify-between gap-2 px-3 lg:px-6 py-3 hover:bg-muted/30 transition-all text-left cursor-pointer',
                  selectedRunId === run.runId && 'bg-primary/5'
                )}
                onClick={() => onViewRun(run.runId)}
              >
                <div className="flex items-center gap-3">
                  {run.status === 'completed' && (
                    <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                  )}
                  {run.status === 'failed' && (
                    <XCircle className="w-4 h-4 text-destructive shrink-0" />
                  )}
                  {run.status === 'running' && (
                    <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />
                  )}
                  <div>
                    <p className="text-sm font-medium">
                      {new Date(run.startedAt).toLocaleString()}
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                      PID {run.pid}
                      {run.finishedAt && ` \u00B7 ${formatElapsed(run.startedAt, run.finishedAt)}`}
                    </p>
                  </div>
                </div>
                <Badge
                  variant="outline"
                  className={cn(
                    'text-[10px] uppercase font-bold tracking-wider',
                    run.status === 'completed'
                      ? 'border-success/30 text-success'
                      : run.status === 'failed'
                        ? 'border-destructive/30 text-destructive'
                        : 'border-primary/30 text-primary'
                  )}
                >
                  {run.status}
                </Badge>
              </button>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
