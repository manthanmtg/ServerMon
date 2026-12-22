import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { CronRunStatus } from '../../types';

const isCronRunStatus = (value: unknown): value is CronRunStatus => {
  if (value === null || typeof value !== 'object') {
    return false;
  }

  const run = value as Record<string, unknown>;

  return (
    typeof run.runId === 'string' &&
    typeof run.jobId === 'string' &&
    typeof run.command === 'string' &&
    typeof run.pid === 'number' &&
    Number.isFinite(run.pid) &&
    typeof run.stdout === 'string' &&
    typeof run.stderr === 'string' &&
    typeof run.startedAt === 'string' &&
    (run.finishedAt === undefined || typeof run.finishedAt === 'string') &&
    (run.status === 'running' || run.status === 'completed' || run.status === 'failed') &&
    (run.exitCode === null || typeof run.exitCode === 'number')
  );
};

export function PastRunsPanel({
  jobId,
  onShowOutput,
}: {
  jobId?: string;
  onShowOutput: (run: CronRunStatus) => void;
}) {
  const [runs, setRuns] = useState<CronRunStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = jobId ? `/api/modules/crons/${jobId}/run` : '/api/modules/crons/all/run'; // Use a generic ID for global
      const res = await resilientFetch(url, { cache: 'no-store', timeout: 8000 });
      if (!res.ok) {
        throw new Error('Unable to load run history.');
      }

      const data = await safeJson<unknown>(res);
      if (!Array.isArray(data) || !data.every((run) => isCronRunStatus(run))) {
        throw new Error('Invalid run history response.');
      }

      setRuns(data);
    } catch {
      setError('Unable to load run history.');
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  if (loading)
    return (
      <div
        role="status"
        aria-label="Loading run history"
        className="text-xs text-muted-foreground animate-pulse py-4"
      >
        Loading runs...
      </div>
    );
  if (error)
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive sm:flex-row sm:items-center sm:justify-between"
      >
        <span>{error}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadRuns()}
          className="min-h-[44px] w-full sm:w-auto"
        >
          Retry
        </Button>
      </div>
    );
  if (runs.length === 0)
    return (
      <div className="text-xs text-muted-foreground py-4 text-center border border-dashed border-border/60 rounded-xl">
        No historical manual runs found.
      </div>
    );

  const isGlobal = !jobId;

  return (
    <div className="space-y-2">
      {!isGlobal && (
        <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-2">
          MANUAL RUN HISTORY
        </p>
      )}
      <div className="md:overflow-x-auto rounded-xl border border-border/40 bg-background/50">
        <table
          aria-label="Manual run history"
          className="w-full text-xs max-md:block md:min-w-[520px]"
        >
          <thead className="bg-muted/30 border-b border-border/40 max-md:sr-only">
            <tr className="text-[10px] uppercase tracking-wider text-muted-foreground">
              <th scope="col" className="py-2 px-3 text-left font-medium">
                Time Started
              </th>
              {isGlobal && (
                <th scope="col" className="py-2 px-3 text-left font-medium">
                  Job / Command
                </th>
              )}
              <th scope="col" className="py-2 px-3 text-left font-medium">
                Status
              </th>
              <th scope="col" className="py-2 px-3 text-right font-medium">
                Action
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40 max-md:block">
            {runs.slice(0, isGlobal ? 50 : 10).map((run) => (
              <tr
                key={run.runId}
                className="hover:bg-muted/10 transition-colors max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-2 max-md:p-3 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
              >
                <td className="py-2 px-3 text-muted-foreground md:whitespace-nowrap max-md:col-start-1 max-md:row-start-1 max-md:font-medium max-md:text-foreground">
                  {new Date(run.startedAt).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </td>
                {isGlobal && (
                  <td className="py-2 px-3 max-md:col-span-full max-md:row-start-2">
                    <span
                      aria-hidden="true"
                      className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground/80 md:hidden"
                    >
                      Command
                    </span>
                    <div
                      className="font-mono text-[10px] max-md:break-all max-md:whitespace-normal md:max-w-[300px] md:truncate"
                      title={run.command}
                    >
                      {run.command}
                    </div>
                  </td>
                )}
                <td className="py-2 px-3 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end">
                  <Badge
                    variant={
                      run.status === 'completed'
                        ? 'success'
                        : run.status === 'running'
                          ? 'warning'
                          : 'destructive'
                    }
                    className="text-[10px] px-1.5 py-0 h-4 uppercase"
                  >
                    {run.status}
                  </Badge>
                </td>
                <td
                  className={
                    isGlobal
                      ? 'py-2 px-3 text-right max-md:col-span-full max-md:row-start-3'
                      : 'py-2 px-3 text-right max-md:col-span-full max-md:row-start-2'
                  }
                >
                  <Button
                    variant="ghost"
                    size="default"
                    onClick={() => onShowOutput(run)}
                    className="min-h-[44px] px-3 text-primary hover:text-primary hover:bg-primary/10 text-[10px] max-md:w-full max-md:border max-md:border-border/60"
                  >
                    VIEW LOG
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {runs.length > (isGlobal ? 50 : 10) && (
          <div className="p-2 text-center text-[10px] text-muted-foreground bg-muted/5 italic border-t border-border/40">
            Showing last {isGlobal ? 50 : 10} runs
          </div>
        )}
      </div>
    </div>
  );
}
