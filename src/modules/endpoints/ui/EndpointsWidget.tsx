'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Waypoints, LoaderCircle, Zap, AlertTriangle, TrendingUp } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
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

function isEndpointListResponse(value: unknown): value is EndpointsListResponse {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { endpoints?: unknown };
  return Array.isArray(candidate.endpoints);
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
  const [initialLoad, setInitialLoad] = useState(true);

  const load = useCallback(async () => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), ENDPOINTS_WIDGET_TIMEOUT_MS);

    try {
      const res = await fetch('/api/modules/endpoints?limit=10', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.ok) {
        const data: unknown = await res.json();
        if (isEndpointListResponse(data)) {
          setEndpoints(data.endpoints);
        }
      }
    } catch {
      // silently ignore for widget
    } finally {
      window.clearTimeout(timeoutId);
      setInitialLoad(false);
    }
  }, []);

  useEffect(() => {
    load();
    const interval = window.setInterval(load, 30000);
    return () => window.clearInterval(interval);
  }, [load]);

  const { total, active, errored, totalHits, topEndpoints } = useMemo(
    () => deriveEndpointWidgetSummary(endpoints),
    [endpoints]
  );

  if (initialLoad && endpoints.length === 0) {
    return (
      <Card className="border-border/60">
        <CardContent role="status" className="flex items-center justify-center py-12">
          <LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin text-primary" />
          <span className="sr-only">Loading endpoints...</span>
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
