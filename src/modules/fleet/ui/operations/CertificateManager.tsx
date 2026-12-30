'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';

interface RouteRow {
  _id: string;
  name?: string;
  domain: string;
  tlsStatus?: string;
  tlsProvider?: string;
  tlsEnabled: boolean;
}

const ROUTES_REQUEST_TIMEOUT_MS = 10000;
const ROUTES_REQUEST_RETRIES = 1;
const ROUTES_RETRY_DELAY_MS = 500;
const ROUTES_RETRY_STATUSES = [502, 503, 504];

function isRouteRow(value: unknown): value is RouteRow {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row._id === 'string' &&
    typeof row.domain === 'string' &&
    typeof row.tlsEnabled === 'boolean' &&
    (row.name === undefined || typeof row.name === 'string') &&
    (row.tlsStatus === undefined || typeof row.tlsStatus === 'string') &&
    (row.tlsProvider === undefined || typeof row.tlsProvider === 'string')
  );
}

function tlsVariant(status: string | undefined): BadgeVariant {
  switch (status) {
    case 'active':
      return 'success';
    case 'pending':
      return 'default';
    case 'failed':
    case 'expired':
      return 'destructive';
    default:
      return 'outline';
  }
}

export function CertificateManager() {
  const [routes, setRoutes] = useState<RouteRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);

    try {
      const res = await resilientFetch('/api/fleet/routes?limit=200', {
        timeout: ROUTES_REQUEST_TIMEOUT_MS,
        retries: ROUTES_REQUEST_RETRIES,
        retryDelay: ROUTES_RETRY_DELAY_MS,
        retryOnStatuses: ROUTES_RETRY_STATUSES,
        signal: controller.signal,
      });
      const body = await safeJson<unknown>(res);
      if (!res.ok) {
        const message =
          body &&
          typeof body === 'object' &&
          'error' in body &&
          typeof (body as { error?: unknown }).error === 'string'
            ? (body as { error: string }).error
            : `HTTP ${res.status}`;
        throw new Error(message);
      }
      if (
        !body ||
        typeof body !== 'object' ||
        !('routes' in body) ||
        !Array.isArray((body as { routes?: unknown }).routes) ||
        !(body as { routes: unknown[] }).routes.every(isRouteRow)
      ) {
        throw new Error('Invalid certificate routes response');
      }
      if (abortRef.current !== controller) return;
      setRoutes((body as { routes: RouteRow[] }).routes);
      setError(null);
    } catch (e) {
      if (controller.signal.aborted || isAbortError(e) || abortRef.current !== controller) {
        return;
      }
      setError(e instanceof Error ? e.message : 'Failed to load certificate routes');
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [load]);

  const groups = (routes ?? []).reduce<Record<string, number>>((acc, r) => {
    const key = r.tlsStatus ?? 'unknown';
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Certificate status</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {error && (
            <div className="space-y-3">
              <div
                role="alert"
                className="rounded border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive"
              >
                {error}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void load()}
                className="min-h-[44px]"
              >
                Retry
              </Button>
            </div>
          )}
          {loading && !routes && (
            <div className="flex justify-center py-12">
              <Spinner />
            </div>
          )}
          {routes && (
            <>
              <div className="flex flex-wrap gap-2 text-xs">
                {Object.entries(groups).map(([k, v]) => (
                  <Badge key={k} variant={tlsVariant(k)}>
                    {k}: {v}
                  </Badge>
                ))}
                {Object.keys(groups).length === 0 && (
                  <span className="text-muted-foreground">No routes configured yet.</span>
                )}
              </div>
              {routes.length > 0 && (
                <div className="md:overflow-x-auto">
                  <table aria-label="Certificate status" className="w-full text-sm max-md:block">
                    <thead className="max-md:sr-only">
                      <tr className="border-b border-border text-left text-muted-foreground">
                        <th scope="col" className="py-2 pr-2 font-medium">
                          Domain
                        </th>
                        <th scope="col" className="py-2 pr-2 font-medium">
                          TLS status
                        </th>
                        <th scope="col" className="py-2 pr-2 font-medium">
                          Provider
                        </th>
                        <th scope="col" className="py-2 pr-2 font-medium">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="max-md:block max-md:divide-y max-md:divide-border/50">
                      {routes.map((r) => (
                        <tr
                          key={r._id}
                          className="border-b border-border/50 hover:bg-muted/25 last:border-none max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-2 max-md:border-b-0 max-md:py-3 max-md:first:pt-0 max-md:last:pb-0 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                        >
                          <td className="py-2 pr-2 font-mono text-xs max-md:col-start-1 max-md:row-start-1 max-md:self-center max-md:break-all">
                            {r.domain}
                          </td>
                          <td className="py-2 pr-2 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end">
                            <Badge variant={tlsVariant(r.tlsStatus)}>
                              {r.tlsStatus ?? 'unknown'}
                            </Badge>
                          </td>
                          <td className="py-2 pr-2 text-xs max-md:col-start-1 max-md:row-start-2 max-md:self-center max-md:break-words">
                            <span
                              aria-hidden="true"
                              className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                            >
                              Provider
                            </span>
                            {r.tlsProvider ?? '—'}
                          </td>
                          <td className="py-2 pr-2 text-right max-md:col-start-2 max-md:row-start-2 max-md:justify-self-end">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled
                              title="Automatic renewal starts in Phase 2"
                              className="max-md:min-h-[44px]"
                            >
                              Renew
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
