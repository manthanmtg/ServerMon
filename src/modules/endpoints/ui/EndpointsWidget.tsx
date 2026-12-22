'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Waypoints, LoaderCircle, Zap, AlertTriangle, TrendingUp, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';
import { cn, relativeTime } from '@/lib/utils';
import type { CustomEndpointDTO, EndpointsListResponse } from '../types';

const METHOD_COLORS: Record<string, string> = {
  GET: 'text-success',
  POST: 'text-primary',
  PUT: 'text-warning',
  PATCH: 'text-info',
  DELETE: 'text-destructive',
};

const ENDPOINTS_WIDGET_TIMEOUT_MS = 8000;
const ENDPOINTS_WIDGET_REQUEST_OPTIONS = {
  cache: 'no-store' as const,
  timeout: ENDPOINTS_WIDGET_TIMEOUT_MS,
  retries: 1,
  retryDelay: 250,
  retryOnStatuses: [502, 503, 504],
};

function isEndpointSummary(value: unknown): value is CustomEndpointDTO {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate._id === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.method === 'string' &&
    typeof candidate.enabled === 'boolean' &&
    typeof candidate.executionCount === 'number' &&
    Number.isFinite(candidate.executionCount)
  );
}

function isEndpointListResponse(value: unknown): value is EndpointsListResponse {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { endpoints?: unknown };
  return Array.isArray(candidate.endpoints) && candidate.endpoints.every(isEndpointSummary);
}

function getEndpointsErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.toLowerCase().includes('timed out')) {
    return 'The endpoints request timed out. Retry to check again.';
  }
  return "We couldn't load endpoint status right now. Retry to check again.";
}

export function deriveEndpointWidgetSummary(endpoints: CustomEndpointDTO[]) {
  let active = 0;
  let errored = 0;
  let totalHits = 0;
  const topEndpoints: CustomEndpointDTO[] = [];

  for (const endpoint of endpoints) {
    if (endpoint.enabled) active += 1;
    if (endpoint.lastStatus && endpoint.lastStatus >= 400) errored += 1;
    totalHits += endpoint.executionCount;

    const insertAt = topEndpoints.findIndex(
      (candidate) => endpoint.executionCount > candidate.executionCount
    );
    if (insertAt === -1) {
      if (topEndpoints.length < 3) topEndpoints.push(endpoint);
    } else {
      topEndpoints.splice(insertAt, 0, endpoint);
      topEndpoints.length = Math.min(topEndpoints.length, 3);
    }
  }

  return {
    total: endpoints.length,
    active,
    errored,
    totalHits,
    topEndpoints,
  };
}

export default function EndpointsWidget() {
  const [endpoints, setEndpoints] = useState<CustomEndpointDTO[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [initialLoad, setInitialLoad] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await resilientFetch('/api/modules/endpoints?limit=10', {
        ...ENDPOINTS_WIDGET_REQUEST_OPTIONS,
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Endpoints request failed (${res.status})`);
      }

      const data = await safeJson<unknown>(res);
      if (!isEndpointListResponse(data)) {
        throw new Error('Received malformed endpoints response');
      }

      if (controller.signal.aborted) return;

      setEndpoints(data.endpoints);
      setHasLoaded(true);
      setErrorMessage(null);
    } catch (err: unknown) {
      if (controller.signal.aborted || isAbortError(err)) return;
      setErrorMessage(getEndpointsErrorMessage(err));
    } finally {
      if (!controller.signal.aborted) {
        setInitialLoad(false);
      }
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = window.setInterval(() => {
      void load();
    }, 30000);
    return () => {
      window.clearInterval(interval);
      abortRef.current?.abort();
    };
  }, [load]);

  const { total, active, errored, totalHits, topEndpoints } = useMemo(
    () => deriveEndpointWidgetSummary(endpoints),
    [endpoints]
  );

  if (initialLoad && !hasLoaded && !errorMessage) {
    return (
      <Card className="border-border/60">
        <CardContent role="status" className="flex items-center justify-center py-12">
          <LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin text-primary" />
          <span className="sr-only">Loading endpoints...</span>
        </CardContent>
      </Card>
    );
  }

  if (!hasLoaded && errorMessage) {
    return (
      <Card className="border-border/60">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Waypoints className="w-4 h-4 text-primary" />
              Endpoints
            </CardTitle>
            <Badge variant="outline" className="text-[10px]">
              unavailable
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div
            role="alert"
            className="rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-sm"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <div className="min-w-0">
                <p className="font-semibold text-destructive">Endpoints unavailable</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{errorMessage}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3 min-h-[44px] gap-1.5"
              onClick={() => {
                setErrorMessage(null);
                setInitialLoad(true);
                void load();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-border/60">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Waypoints className="w-4 h-4 text-primary" />
            Endpoints
          </CardTitle>
          <Badge variant={errored > 0 ? 'warning' : 'success'} className="text-[10px]">
            {active}/{total} active
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        {errorMessage && (
          <div
            role="alert"
            className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <span className="min-w-0 flex-1">{errorMessage}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] shrink-0 gap-1.5"
              onClick={() => void load()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </Button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          <div className="flex items-center gap-1.5">
            <Zap className="w-3 h-3 text-success" />
            <span className="text-muted-foreground">Active</span>
            <span className="ml-auto font-semibold">{active}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-3 h-3 text-warning" />
            <span className="text-muted-foreground">Errored</span>
            <span className="ml-auto font-semibold">{errored}</span>
          </div>
          <div className="flex items-center gap-1.5 col-span-2">
            <TrendingUp className="w-3 h-3 text-primary" />
            <span className="text-muted-foreground">Total Hits</span>
            <span className="ml-auto font-semibold">{totalHits.toLocaleString()}</span>
          </div>
        </div>

        {topEndpoints.length > 0 && (
          <div className="mt-3 space-y-1.5">
            <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
              Top Endpoints
            </p>
            {topEndpoints.map((ep) => (
              <div key={ep._id} className="flex items-center gap-2 text-xs">
                <span
                  className={cn(
                    'font-mono font-bold text-[10px]',
                    METHOD_COLORS[ep.method] || 'text-foreground'
                  )}
                >
                  {ep.method}
                </span>
                <span className="truncate text-foreground">{ep.name}</span>
                <span className="ml-auto text-muted-foreground shrink-0">
                  {ep.lastExecutedAt ? relativeTime(ep.lastExecutedAt) : '—'}
                </span>
              </div>
            ))}
          </div>
        )}

        {total === 0 && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-muted/50 border border-border/50 px-3 py-2 text-xs text-muted-foreground">
            <Waypoints className="w-3.5 h-3.5 shrink-0" />
            No endpoints configured yet
          </div>
        )}
      </CardContent>
    </Card>
  );
}
