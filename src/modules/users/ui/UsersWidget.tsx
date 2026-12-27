'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Users,
  Shield,
  Key,
  ArrowRight,
  ShieldCheck,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';
import { summarizeUserStats, type UserStats } from './userStats';

const REQUEST_OPTIONS = {
  cache: 'no-store' as const,
  timeout: 8000,
  retries: 1,
  retryDelay: 250,
  retryOnStatuses: [502, 503, 504],
};

function isUserListPayload(payload: unknown): payload is unknown[] {
  return Array.isArray(payload);
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.includes('timed out')) {
    return 'Loading user counts timed out. Try again or open Users & Permissions.';
  }
  return "We couldn't load user counts. Try again or open Users & Permissions.";
}

export default function UsersWidget() {
  const [stats, setStats] = useState<UserStats>({ osCount: 0, webCount: 0, admins: 0 });
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const fetchStats = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const [osRes, webRes] = await Promise.all([
        resilientFetch('/api/modules/users?type=os', {
          ...REQUEST_OPTIONS,
          signal: controller.signal,
        }),
        resilientFetch('/api/modules/users?type=web', {
          ...REQUEST_OPTIONS,
          signal: controller.signal,
        }),
      ]);

      if (!osRes.ok || !webRes.ok) {
        throw new Error('Failed to fetch user statistics');
      }

      const [osPayload, webPayload] = await Promise.all([
        safeJson<unknown>(osRes),
        safeJson<unknown>(webRes),
      ]);

      if (!isUserListPayload(osPayload) || !isUserListPayload(webPayload)) {
        throw new Error('Received malformed user statistics');
      }

      if (controller.signal.aborted) return;

      setStats(
        summarizeUserStats({
          osPayload,
          webPayload,
        })
      );
      setErrorMessage(null);
    } catch (err: unknown) {
      if (controller.signal.aborted || isAbortError(err)) return;
      setErrorMessage(getErrorMessage(err));
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    void fetchStats();

    return () => {
      abortRef.current?.abort();
    };
  }, [fetchStats]);

  return (
    <div className="flex flex-col h-full gap-4">
      {isLoading ? (
        <div role="status" aria-label="Loading user statistics" className="sr-only" />
      ) : null}

      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
            <Users className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-sm font-semibold">Users & Access</h3>
            <p className="text-[11px] text-muted-foreground uppercase tracking-wider font-medium">
              Perms Overview
            </p>
          </div>
        </div>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-sm"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="font-semibold text-destructive">User statistics unavailable</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{errorMessage}</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] gap-1.5"
              onClick={() => void fetchStats()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </Button>
            <a
              href="/users"
              className="inline-flex min-h-[44px] items-center gap-1 rounded-md px-1 text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Open Users &amp; Permissions
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-accent/30 border border-border/50 transition-colors hover:border-border/80 hover:bg-accent/45">
              {isLoading ? (
                <div className="h-7 w-12 bg-muted animate-pulse rounded-md" />
              ) : (
                <div className="text-xl font-bold tabular-nums">{stats.webCount}</div>
              )}
              <div className="flex items-center gap-1.5 mt-0.5">
                <ShieldCheck className="w-3 h-3 text-success" aria-hidden="true" />
                <span className="text-[10px] font-medium text-muted-foreground uppercase">
                  Web Users
                </span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-accent/30 border border-border/50 transition-colors hover:border-border/80 hover:bg-accent/45">
              {isLoading ? (
                <div className="h-7 w-12 bg-muted animate-pulse rounded-md" />
              ) : (
                <div className="text-xl font-bold tabular-nums">{stats.osCount}</div>
              )}
              <div className="flex items-center gap-1.5 mt-0.5">
                <Key className="w-3 h-3 text-warning" aria-hidden="true" />
                <span className="text-[10px] font-medium text-muted-foreground uppercase">
                  OS Users
                </span>
              </div>
            </div>
          </div>

          <div className="mt-2 space-y-2">
            <div className="flex items-center justify-between p-2 rounded-lg bg-success/5 border border-success/15">
              <div className="flex items-center gap-2">
                <Shield className="w-3.5 h-3.5 text-success" aria-hidden="true" />
                <span className="text-[11px] font-medium">Active Admins</span>
              </div>
              {isLoading ? (
                <Loader2 className="w-4 h-4 text-success animate-spin" aria-hidden="true" />
              ) : (
                <span className="text-xs font-bold tabular-nums text-success">{stats.admins}</span>
              )}
            </div>
          </div>

          <div className="flex-1" />

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/50">
            <div className="flex items-center gap-2 min-w-0">
              <div
                className={`w-2 h-2 shrink-0 rounded-full ${isLoading ? 'animate-pulse bg-muted-foreground' : 'bg-success'}`}
                aria-hidden="true"
              />
              <span className="text-[11px] font-medium text-muted-foreground truncate">
                {isLoading ? 'Loading user data' : 'User data loaded'}
              </span>
            </div>
            <a
              href="/users"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md px-1.5 -mr-1.5 text-[11px] font-bold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group"
            >
              Manage{' '}
              <ArrowRight
                className="w-3 h-3 transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </a>
          </div>
        </>
      )}
    </div>
  );
}
