'use client';
import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ServerCog } from 'lucide-react';
import { deriveNodeStatus } from '@/lib/fleet/status';
import { asTunnelStatus, type NodeStatus } from '@/lib/fleet/enums';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';

const FLEET_WIDGET_TIMEOUT_MS = 4000;
const FLEET_WIDGET_REQUEST_OPTIONS = {
  cache: 'no-store' as const,
  timeout: FLEET_WIDGET_TIMEOUT_MS,
  retries: 1,
  retryDelay: 250,
  retryOnStatuses: [502, 503, 504],
};

interface NodeSummary {
  _id: string;
  status: string;
  tunnelStatus: string;
  computedStatus?: NodeStatus;
  lastSeen?: string;
  maintenance?: { enabled: boolean };
  pairingVerifiedAt?: string | null;
}

interface FleetCounts {
  total: number;
  online: number;
  degraded: number;
  offline: number;
}

function isNodeSummary(value: unknown): value is NodeSummary {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate._id === 'string' &&
    typeof candidate.status === 'string' &&
    typeof candidate.tunnelStatus === 'string'
  );
}

function parseNodeSummaries(payload: unknown): NodeSummary[] | null {
  if (typeof payload !== 'object' || payload === null || !('nodes' in payload)) {
    return null;
  }
  const { nodes } = payload as { nodes?: unknown };
  if (!Array.isArray(nodes) || !nodes.every(isNodeSummary)) {
    return null;
  }
  return nodes;
}

function parseValidDate(value: string | undefined): Date | undefined {
  if (typeof value !== 'string') return undefined;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? undefined : new Date(timestamp);
}

function getFleetErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error.message.toLowerCase().includes('timed out')) {
      return 'Fleet request timed out';
    }
    if (error.message) {
      return error.message;
    }
  }
  return 'Failed to load fleet status';
}

export default function FleetWidget() {
  const [nodes, setNodes] = useState<NodeSummary[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await resilientFetch('/api/fleet/nodes?limit=200', {
        ...FLEET_WIDGET_REQUEST_OPTIONS,
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await safeJson<unknown>(res);
      const parsed = parseNodeSummaries(data);
      if (!parsed) throw new Error('Received malformed fleet response');
      if (!mountedRef.current || controller.signal.aborted) return;
      setNodes(parsed);
      setHasLoaded(true);
      setError(null);
    } catch (e: unknown) {
      if (isAbortError(e) || !mountedRef.current || controller.signal.aborted) return;
      setError(getFleetErrorMessage(e));
    } finally {
      if (mountedRef.current && !controller.signal.aborted) {
        setLoading(false);
      }
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    const iv = setInterval(() => {
      void load();
    }, 10_000);
    return () => {
      mountedRef.current = false;
      clearInterval(iv);
      abortRef.current?.abort();
    };
  }, [load]);

  const counts = useMemo<FleetCounts>(() => {
    const now = new Date();
    const acc: FleetCounts = { total: 0, online: 0, degraded: 0, offline: 0 };
    for (const n of nodes) {
      const s =
        n.computedStatus ??
        deriveNodeStatus({
          lastSeen: parseValidDate(n.lastSeen),
          tunnelStatus: asTunnelStatus(n.tunnelStatus),
          maintenanceEnabled: n.maintenance?.enabled,
          unpaired: !n.pairingVerifiedAt,
          now,
        });
      if (s === 'online' || s === 'degraded' || s === 'offline') {
        acc[s] += 1;
      }
      acc.total += 1;
    }
    return acc;
  }, [nodes]);

  const showPlaceholder = loading || (error !== null && !hasLoaded);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ServerCog className="h-5 w-5 text-primary" />
          <CardTitle>Fleet Overview</CardTitle>
        </div>
        <Link href="/fleet" className="text-sm text-primary underline-offset-4 hover:underline">
          View fleet
        </Link>
      </CardHeader>
      <CardContent>
        {error && (
          <div
            role="alert"
            className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <span className="truncate">{error}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="shrink-0 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => {
                void load();
              }}
            >
              Retry
            </Button>
          </div>
        )}
        <div
          className="grid grid-cols-2 md:grid-cols-4 gap-2"
          aria-busy={loading}
          aria-label={loading ? 'Loading fleet overview' : undefined}
        >
          <StatCell label="Total" value={showPlaceholder ? '—' : counts.total} />
          <StatCell
            label="Online"
            value={showPlaceholder ? '—' : counts.online}
            variant="success"
          />
          <StatCell
            label="Degraded"
            value={showPlaceholder ? '—' : counts.degraded}
            variant="warning"
          />
          <StatCell
            label="Offline"
            value={showPlaceholder ? '—' : counts.offline}
            variant="destructive"
          />
        </div>
      </CardContent>
    </Card>
  );
}

const StatCell = memo(function StatCell({
  label,
  value,
  variant,
}: {
  label: string;
  value: number | string;
  variant?: 'success' | 'warning' | 'destructive';
}) {
  const color =
    variant === 'success'
      ? 'text-success'
      : variant === 'warning'
        ? 'text-warning'
        : variant === 'destructive'
          ? 'text-destructive'
          : '';
  return (
    <motion.div
      whileHover={{ y: -2, transition: { duration: 0.2 } }}
      className="rounded-lg border border-border bg-card/50 p-3 shadow-sm transition-all duration-300 hover:shadow-md hover:border-primary/40"
    >
      <div className="text-xs text-muted-foreground font-medium uppercase tracking-wide">
        {label}
      </div>
      <div className={`mt-1 text-2xl font-bold tracking-tight ${color}`}>{value}</div>
    </motion.div>
  );
});
