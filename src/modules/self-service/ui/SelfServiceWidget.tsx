'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Package,
  ArrowRight,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { WidgetCardSkeleton } from '@/components/ui/skeleton';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import { cn } from '@/lib/utils';
import type { InstallJob, TemplateListItem } from '../types';
import { summarizeInstallJobs } from './widgetStats';

const REQUEST_OPTIONS = {
  cache: 'no-store' as const,
  timeout: 8000,
  retries: 1,
  retryDelay: 250,
  retryOnStatuses: [502, 503, 504],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isTemplateList(value: unknown): value is TemplateListItem[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string'
    )
  );
}

function isInstallJobList(value: unknown): value is InstallJob[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item.id === 'string' &&
        typeof item.templateName === 'string' &&
        typeof item.methodId === 'string' &&
        typeof item.status === 'string'
    )
  );
}

function formatLoadError(
  templatesFailed: boolean,
  historyFailed: boolean,
  hasTemplates: boolean,
  hasJobs: boolean
): string | null {
  if (!templatesFailed && !historyFailed) return null;
  if (templatesFailed && historyFailed) {
    return hasTemplates || hasJobs
      ? 'Unable to refresh self-service data. Showing previous data.'
      : 'Unable to load self-service data.';
  }
  if (templatesFailed) {
    return hasTemplates
      ? 'Unable to refresh templates. Showing previous data.'
      : 'Unable to load templates.';
  }
  return hasJobs
    ? 'Unable to refresh install history. Showing previous data.'
    : 'Unable to load install history.';
}

export default function SelfServiceWidget() {
  const [templates, setTemplates] = useState<TemplateListItem[] | null>(null);
  const [jobs, setJobs] = useState<InstallJob[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const hasTemplatesRef = useRef(false);
  const hasJobsRef = useRef(false);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const [templatesResult, historyResult] = await Promise.allSettled([
        resilientFetch('/api/modules/self-service/templates', {
          ...REQUEST_OPTIONS,
          signal: controller.signal,
        }),
        resilientFetch('/api/modules/self-service/history', {
          ...REQUEST_OPTIONS,
          signal: controller.signal,
        }),
      ]);

      if (controller.signal.aborted) return;

      let templatesFailed = false;
      if (templatesResult.status === 'fulfilled' && templatesResult.value.ok) {
        const data = await safeJson<{ templates?: unknown }>(templatesResult.value);
        if (controller.signal.aborted) return;
        if (isTemplateList(data?.templates)) {
          setTemplates(data.templates);
          hasTemplatesRef.current = true;
        } else {
          templatesFailed = true;
        }
      } else {
        templatesFailed = true;
      }

      let historyFailed = false;
      if (historyResult.status === 'fulfilled' && historyResult.value.ok) {
        const data = await safeJson<{ jobs?: unknown }>(historyResult.value);
        if (controller.signal.aborted) return;
        if (isInstallJobList(data?.jobs)) {
          setJobs(data.jobs);
          hasJobsRef.current = true;
        } else {
          historyFailed = true;
        }
      } else {
        historyFailed = true;
      }

      setLoadError(
        formatLoadError(templatesFailed, historyFailed, hasTemplatesRef.current, hasJobsRef.current)
      );
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = setInterval(() => {
      void load();
    }, 15000);
    return () => {
      clearInterval(interval);
      abortRef.current?.abort();
    };
  }, [load]);

  const { recentJobs, successCount, failedCount, runningCount } = useMemo(
    () => summarizeInstallJobs(jobs ?? []),
    [jobs]
  );

  if (loading) return <WidgetCardSkeleton />;

  const hasAnyData = templates !== null || jobs !== null;

  return (
    <Card className="border-border/60">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Package aria-hidden="true" className="w-4 h-4 shrink-0 text-primary" />
            Self Service
          </CardTitle>
          <a
            href="/self-service"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md border border-transparent px-3 text-[11px] font-medium text-primary transition-all duration-200 hover:border-border/60 hover:bg-accent/35 hover:text-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.99]"
            aria-label="View all self-service templates"
          >
            View all
            <ArrowRight aria-hidden="true" className="w-3 h-3" />
          </a>
        </div>
      </CardHeader>
      <CardContent>
        {loadError && (
          <div
            role="status"
            className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <span className="min-w-0">{loadError}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] shrink-0"
              onClick={() => void load()}
            >
              <RefreshCw aria-hidden="true" className="w-3 h-3" />
              Retry
            </Button>
          </div>
        )}

        {hasAnyData && (
          <div className="grid grid-cols-3 gap-2 mb-3">
            <div className="rounded-lg border border-border/60 bg-muted/50 p-2 text-center">
              <div className="text-lg font-bold tabular-nums">
                {templates ? templates.length : '—'}
              </div>
              <div className="text-[10px] text-muted-foreground">Templates</div>
            </div>
            <div className="rounded-lg border border-success/20 bg-success/10 p-2 text-center">
              <div className="text-lg font-bold tabular-nums text-success">
                {jobs ? successCount : '—'}
              </div>
              <div className="text-[10px] text-muted-foreground">Installed</div>
            </div>
            <div
              className={cn(
                'rounded-lg border p-2 text-center',
                jobs && runningCount > 0
                  ? 'border-primary/20 bg-primary/10'
                  : jobs && failedCount > 0
                    ? 'border-destructive/20 bg-destructive/10'
                    : 'border-border/60 bg-muted/50'
              )}
            >
              <div
                className={cn(
                  'text-lg font-bold tabular-nums',
                  jobs && runningCount > 0
                    ? 'text-primary'
                    : jobs && failedCount > 0
                      ? 'text-destructive'
                      : ''
                )}
              >
                {jobs ? (runningCount > 0 ? runningCount : failedCount) : '—'}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {runningCount > 0 ? 'Running' : 'Failed'}
              </div>
            </div>
          </div>
        )}

        {jobs !== null && recentJobs.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
              Recent
            </p>
            {recentJobs.map((job) => (
              <div
                key={job.id}
                className="flex min-w-0 items-center gap-2 rounded-md border border-border/40 bg-muted/30 px-2.5 py-2 text-xs transition-colors hover:bg-muted/50"
              >
                {job.status === 'success' && (
                  <CheckCircle2 aria-hidden="true" className="w-3 h-3 text-success shrink-0" />
                )}
                {job.status === 'failed' && (
                  <XCircle aria-hidden="true" className="w-3 h-3 text-destructive shrink-0" />
                )}
                {job.status === 'running' && (
                  <Loader2
                    aria-hidden="true"
                    className="w-3 h-3 text-primary animate-spin shrink-0"
                  />
                )}
                {!['success', 'failed', 'running'].includes(job.status) && (
                  <Clock aria-hidden="true" className="w-3 h-3 text-muted-foreground shrink-0" />
                )}
                <span className="min-w-0 flex-1 truncate">{job.templateName}</span>
                <Badge variant="secondary" className="text-[9px] px-1.5 py-0 shrink-0">
                  {job.methodId}
                </Badge>
              </div>
            ))}
          </div>
        )}

        {jobs !== null && recentJobs.length === 0 && (
          <p className="rounded-lg border border-dashed border-border/60 bg-muted/20 px-3 py-4 text-center text-xs text-muted-foreground">
            No installations yet
          </p>
        )}
      </CardContent>
    </Card>
  );
}
