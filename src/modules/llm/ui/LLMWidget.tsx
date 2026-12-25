'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Orbit } from 'lucide-react';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';

interface LLMSummaryItem {
  serverId: string;
  enabled: boolean;
  seen?: number;
  error?: string;
  count: number;
}

const REACHABLE_TTL_MS = 150_000;
const REFRESH_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 5_000;
const SUMMARY_REQUEST_OPTIONS = {
  cache: 'no-store' as const,
  timeout: REQUEST_TIMEOUT_MS,
  retries: 1,
  retryDelay: 250,
  retryOnStatuses: [502, 503, 504],
};

function parseSummaryItems(payload: unknown): LLMSummaryItem[] | null {
  if (!Array.isArray(payload)) return null;

  const items: LLMSummaryItem[] = [];
  for (const entry of payload) {
    if (!entry || typeof entry !== 'object') return null;
    const item = entry as Record<string, unknown>;
    if (
      typeof item.serverId !== 'string' ||
      typeof item.enabled !== 'boolean' ||
      typeof item.count !== 'number' ||
      !Number.isFinite(item.count)
    ) {
      return null;
    }
    const seen =
      item.seen === undefined || item.seen === null
        ? undefined
        : typeof item.seen === 'number' && Number.isFinite(item.seen)
          ? item.seen
          : null;
    if (seen === null) return null;

    const error =
      item.error === undefined || item.error === null
        ? undefined
        : typeof item.error === 'string'
          ? item.error
          : null;
    if (error === null) return null;

    items.push({ serverId: item.serverId, enabled: item.enabled, seen, error, count: item.count });
  }

  return items;
}

function formatSummary(rows: LLMSummaryItem[]): string {
  if (rows.length === 0) return 'No instances registered';

  const now = Date.now();
  const reachable = rows.filter(
    (item) => item.enabled && item.seen && !item.error && now - item.seen < REACHABLE_TTL_MS
  ).length;
  const models = rows.reduce((total, item) => total + item.count, 0);

  return `${reachable} / ${rows.length} reachable · ${models} models`;
}

function getErrorStatus(error: unknown): string {
  if (error instanceof Error && error.message.toLowerCase().includes('timed out')) {
    return 'Status timed out';
  }
  return 'Status unavailable';
}

export default function LLMWidget({ nodeId }: { nodeId?: string }) {
  const [summary, setSummary] = useState<string>('Checking…');

  useEffect(() => {
    let active = true;
    let currentController: AbortController | null = null;

    async function loadSummary() {
      currentController?.abort();
      const controller = new AbortController();
      currentController = controller;

      try {
        const res = await resilientFetch('/api/modules/llm?summary', {
          ...SUMMARY_REQUEST_OPTIONS,
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const payload = await safeJson<unknown>(res);
        const parsed = parseSummaryItems(payload);
        if (!parsed) throw new Error('Invalid LLM summary payload');

        if (!active || controller.signal.aborted) return;
        const rows = nodeId ? parsed.filter((item) => item.serverId === nodeId) : parsed;
        setSummary(formatSummary(rows));
      } catch (err: unknown) {
        if (isAbortError(err) || !active || controller.signal.aborted) return;
        setSummary(getErrorStatus(err));
      } finally {
        if (currentController === controller) {
          currentController = null;
        }
      }
    }

    void loadSummary();
    const timer = setInterval(() => {
      void loadSummary();
    }, REFRESH_INTERVAL_MS);

    return () => {
      active = false;
      currentController?.abort();
      clearInterval(timer);
    };
  }, [nodeId]);

  return (
    <Link
      href="/llm?view=Instances"
      className="flex min-h-[44px] items-center gap-3 rounded-xl border border-border bg-card p-4 text-sm transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Orbit className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <strong className="shrink-0 font-semibold text-foreground">LLM</strong>
      <span className="min-w-0 truncate text-muted-foreground">{summary}</span>
      <ArrowUpRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}
