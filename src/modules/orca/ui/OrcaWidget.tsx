'use client';

import Link from 'next/link';
import { Waves, ArrowUpRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';

const REQUEST_TIMEOUT_MS = 5_000;
const WIDGET_REQUEST_OPTIONS = {
  cache: 'no-store' as const,
  timeout: REQUEST_TIMEOUT_MS,
  retries: 1,
  retryDelay: 250,
  retryOnStatuses: [502, 503, 504],
};

function parseOrcaWidgetStatus(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || !('status' in payload)) {
    return null;
  }
  const status = (payload as { status?: unknown }).status;
  return typeof status === 'string' && status.trim().length > 0 ? status.trim() : null;
}

export default function OrcaWidget() {
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function loadStatus() {
      try {
        const response = await resilientFetch('/api/modules/orca?widget=1', {
          ...WIDGET_REQUEST_OPTIONS,
          signal: controller.signal,
        });
        if (!response.ok) return;
        const payload = await safeJson<unknown>(response);
        const nextStatus = parseOrcaWidgetStatus(payload);
        if (!controller.signal.aborted && nextStatus) {
          setStatus(nextStatus);
        }
      } catch (err: unknown) {
        if (isAbortError(err) || controller.signal.aborted) return;
        // Keep widget hidden when Orca is unavailable, disabled, or timed out.
      }
    }

    void loadStatus();
    return () => controller.abort();
  }, []);

  if (!status) return null;

  return (
    <Link
      href="/orca"
      className="flex min-h-[44px] items-center gap-3 rounded-xl border border-border bg-card p-4 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Waves className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <span className="font-medium text-foreground">Orca</span>
      <span className="ml-auto truncate capitalize text-muted-foreground">{status}</span>
      <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}
