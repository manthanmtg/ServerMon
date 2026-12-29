'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, XCircle, Loader2, Clock, RotateCcw, Eye } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { InstallJob, JobStatus } from '../../types';

interface StatusConfig {
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  color: string;
  iconColor: string;
  label: string;
}

const STATUS_CONFIG: Record<JobStatus, StatusConfig> = {
  pending: {
    icon: Clock,
    color: 'bg-muted text-muted-foreground',
    iconColor: 'text-muted-foreground',
    label: 'Pending',
  },
  running: {
    icon: Loader2,
    color: 'bg-primary/10 text-primary',
    iconColor: 'text-primary animate-spin',
    label: 'Running',
  },
  success: {
    icon: CheckCircle2,
    color: 'bg-success/10 text-success',
    iconColor: 'text-success',
    label: 'Success',
  },
  failed: {
    icon: XCircle,
    color: 'bg-destructive/10 text-destructive',
    iconColor: 'text-destructive',
    label: 'Failed',
  },
  cancelled: {
    icon: XCircle,
    color: 'bg-muted text-muted-foreground',
    iconColor: 'text-muted-foreground',
    label: 'Cancelled',
  },
  'rolling-back': {
    icon: RotateCcw,
    color: 'bg-warning/10 text-warning',
    iconColor: 'text-warning',
    label: 'Rolling Back',
  },
};

interface InstallHistoryProps {
  onViewJob: (jobId: string) => void;
  onRollback: (jobId: string) => void;
}

export function InstallHistory({ onViewJob, onRollback }: InstallHistoryProps) {
  const [jobs, setJobs] = useState<InstallJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/modules/self-service/history', {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) throw new Error('Failed to load history');
      const data: unknown = await res.json();
      if (!data || typeof data !== 'object' || !('jobs' in data) || !Array.isArray(data.jobs)) {
        throw new Error('Invalid history response');
      }
      if (!mountedRef.current) return;
      setJobs(data.jobs as InstallJob[]);
      setError(false);
    } catch {
      if (!mountedRef.current) return;
      setError(true);
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    load();
    const interval = setInterval(load, 5000);
    return () => {
      mountedRef.current = false;
      clearInterval(interval);
    };
  }, [load]);

  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"
      >
        <Loader2 aria-hidden={true} className="w-5 h-5 animate-spin" />
        <span>Loading installation history...</span>
      </div>
    );
  }

  if (error && jobs.length === 0) {
    return (
      <p role="alert" className="text-center py-12 text-sm text-destructive">
        Unable to load installation history. Retrying automatically.
      </p>
    );
  }

  if (jobs.length === 0) {
    return (
      <div className="text-center py-12">
        <Clock aria-hidden={true} className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
        <p className="text-sm text-muted-foreground">No installation history yet</p>
        <p className="text-xs text-muted-foreground mt-1">
          Install something from the catalog to get started
        </p>
      </div>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Install History</CardTitle>
      </CardHeader>
      <CardContent>
        {error && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            Unable to refresh installation history. Retrying automatically.
          </p>
        )}
        <div className="space-y-2">
          {jobs.map((job) => {
            const conf = STATUS_CONFIG[job.status] ?? STATUS_CONFIG.pending;
            const StatusIcon = conf.icon;
            const completedSteps = job.steps.filter((s) => s.status === 'success').length;
            const totalSteps = job.steps.length;

            return (
              <div
                key={job.id}
                className="flex items-center gap-3 p-3 rounded-lg border hover:border-primary/20 transition-colors"
              >
                <StatusIcon aria-hidden={true} className={cn('w-4 h-4 shrink-0', conf.iconColor)} />
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium truncate">{job.templateName}</span>
                    <Badge className={cn('text-[10px] px-1.5 py-0', conf.color)}>
                      {conf.label}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                    <span className="text-[11px] text-muted-foreground">via {job.methodId}</span>
                    {job.config.domain && (
                      <span className="text-[11px] text-muted-foreground truncate max-w-full">
                        &bull; {String(job.config.domain)}
                      </span>
                    )}
                    {totalSteps > 0 && (
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        &bull; {completedSteps}/{totalSteps} steps
                      </span>
                    )}
                    {job.startedAt && (
                      <span className="text-[10px] text-muted-foreground tabular-nums sm:ml-auto">
                        {formatTime(job.startedAt)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onViewJob(job.id)}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    title="View details"
                    aria-label={`View details for ${job.templateName}`}
                  >
                    <Eye aria-hidden={true} className="w-4 h-4 text-muted-foreground" />
                  </button>
                  {(job.status === 'failed' || job.status === 'success') && (
                    <button
                      type="button"
                      onClick={() => onRollback(job.id)}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md hover:bg-destructive/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                      title="Rollback"
                      aria-label={`Rollback ${job.templateName}`}
                    >
                      <RotateCcw aria-hidden={true} className="w-4 h-4 text-muted-foreground" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function formatTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;

  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60_000);

  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return date.toLocaleDateString();
}
