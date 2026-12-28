'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';

const ALERTS_FETCH_TIMEOUT_MS = 10_000;
const TRANSIENT_RETRY_STATUSES = [502, 503, 504];

interface NodeRow {
  _id: string;
  name: string;
  slug?: string;
  status: string;
  tunnelStatus?: string;
  computedStatus?: string;
}

interface RouteRow {
  _id: string;
  name?: string;
  slug?: string;
  domain: string;
  status?: string;
  dnsStatus?: string;
  tlsStatus?: string;
}

interface LogEvent {
  _id: string;
  createdAt: string;
  message?: string;
  eventType?: string;
  nodeId?: string;
  routeId?: string;
}

interface Alert {
  id: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  description: string;
  href?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function isNodeRow(value: unknown): value is NodeRow {
  return (
    isRecord(value) &&
    typeof value._id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.status === 'string' &&
    isOptionalString(value.computedStatus)
  );
}

function isRouteRow(value: unknown): value is RouteRow {
  return (
    isRecord(value) &&
    typeof value._id === 'string' &&
    typeof value.domain === 'string' &&
    isOptionalString(value.dnsStatus) &&
    isOptionalString(value.tlsStatus)
  );
}

function isLogEvent(value: unknown): value is LogEvent {
  return (
    isRecord(value) &&
    typeof value._id === 'string' &&
    typeof value.createdAt === 'string' &&
    isOptionalString(value.message) &&
    isOptionalString(value.eventType)
  );
}

function getErrorMessage(body: unknown, status: number): string {
  if (isRecord(body) && typeof body.error === 'string' && body.error.trim().length > 0) {
    return body.error;
  }
  return `HTTP ${status}`;
}

async function fetchAlertSource<T>(
  url: string,
  key: string,
  guard: (value: unknown) => value is T,
  signal: AbortSignal
): Promise<T[]> {
  const res = await resilientFetch(url, {
    cache: 'no-store',
    timeout: ALERTS_FETCH_TIMEOUT_MS,
    retries: 1,
    retryDelay: 500,
    retryOnStatuses: TRANSIENT_RETRY_STATUSES,
    signal,
  });
  const data = await safeJson<unknown>(res);
  if (!res.ok) {
    throw new Error(getErrorMessage(data, res.status));
  }
  if (!isRecord(data) || !Array.isArray(data[key]) || !data[key].every(guard)) {
    throw new Error(`Malformed ${key} response`);
  }
  return data[key];
}

function severityVariant(s: Alert['severity']): BadgeVariant {
  if (s === 'error') return 'destructive';
  if (s === 'warning') return 'warning';
  return 'outline';
}

export function FleetAlertsPanel() {
  const [loading, setLoading] = useState(true);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const load = async () => {
      setLoading(true);
      try {
        const [nodesResult, routesResult, logsResult] = await Promise.allSettled([
          fetchAlertSource('/api/fleet/nodes?limit=200', 'nodes', isNodeRow, controller.signal),
          fetchAlertSource('/api/fleet/routes?limit=200', 'routes', isRouteRow, controller.signal),
          fetchAlertSource(
            '/api/fleet/logs?level=error&limit=50',
            'events',
            isLogEvent,
            controller.signal
          ),
        ]);

        if (cancelled) return;

        const derived: Alert[] = [];
        const errors: string[] = [];

        if (nodesResult.status === 'fulfilled') {
          const bad = nodesResult.value.filter((n) => {
            const s = n.computedStatus ?? n.status;
            return s === 'offline' || s === 'error' || s === 'degraded';
          });
          if (bad.length > 0) {
            derived.push({
              id: 'nodes.bad',
              severity: bad.some((n) => (n.computedStatus ?? n.status) === 'error')
                ? 'error'
                : 'warning',
              title: `${bad.length} node(s) unhealthy`,
              description: bad
                .slice(0, 5)
                .map((n) => `${n.name} (${n.computedStatus ?? n.status})`)
                .join(', '),
              href: '/fleet',
            });
          }
        } else if (!isAbortError(nodesResult.reason)) {
          errors.push(
            `Nodes: ${nodesResult.reason instanceof Error ? nodesResult.reason.message : 'failed to load'}`
          );
        }

        if (routesResult.status === 'fulfilled') {
          const bad = routesResult.value.filter(
            (r) =>
              (r.dnsStatus && r.dnsStatus !== 'ok' && r.dnsStatus !== 'unknown') ||
              (r.tlsStatus && r.tlsStatus !== 'active' && r.tlsStatus !== 'unknown')
          );
          if (bad.length > 0) {
            derived.push({
              id: 'routes.bad',
              severity: 'warning',
              title: `${bad.length} route(s) with bad DNS/TLS`,
              description: bad
                .slice(0, 5)
                .map((r) => r.domain)
                .join(', '),
              href: '/fleet/routes',
            });
          }
        } else if (!isAbortError(routesResult.reason)) {
          errors.push(
            `Routes: ${routesResult.reason instanceof Error ? routesResult.reason.message : 'failed to load'}`
          );
        }

        if (logsResult.status === 'fulfilled') {
          const events = logsResult.value;
          if (events.length > 0) {
            derived.push({
              id: 'logs.errors',
              severity: 'error',
              title: `${events.length} recent error event(s)`,
              description: events
                .slice(0, 3)
                .map((e) => e.message ?? e.eventType ?? '')
                .filter(Boolean)
                .join(' · '),
              href: '/fleet/logs',
            });
          }
        } else if (!isAbortError(logsResult.reason)) {
          errors.push(
            `Logs: ${logsResult.reason instanceof Error ? logsResult.reason.message : 'failed to load'}`
          );
        }

        setAlerts(derived);
        setError(errors.length > 0 ? `Failed to load fleet alerts (${errors.join('; ')})` : null);
      } catch (e) {
        if (!cancelled && !isAbortError(e)) {
          setError(e instanceof Error ? e.message : 'Failed to load fleet alerts');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [reloadToken]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Fleet alerts</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive"
          >
            <span>{error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReloadToken((token) => token + 1)}
            >
              Retry
            </Button>
          </div>
        )}
        {loading && (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        )}
        {!loading && !error && alerts.length === 0 && (
          <p className="text-sm text-muted-foreground">All fleet systems healthy.</p>
        )}
        {!loading && alerts.length > 0 && (
          <ul className="space-y-2">
            {alerts.map((a) => (
              <li key={a.id} className="rounded border border-border p-2 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant={severityVariant(a.severity)}>{a.severity}</Badge>
                  {a.href && (
                    <Link href={a.href} className="text-xs underline text-primary">
                      View
                    </Link>
                  )}
                </div>
                <div className="text-sm font-medium">{a.title}</div>
                <div className="text-xs text-muted-foreground">{a.description}</div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
