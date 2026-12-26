'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle,
  Globe,
  LoaderCircle,
  Lock,
  Play,
  RefreshCw,
  Server,
  Settings,
  XCircle,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { PageSkeleton } from '@/components/ui/skeleton';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';
import { cn } from '@/lib/utils';
import type { NginxSnapshot, NginxConfigTest } from '../types';
import { NginxHostWizard } from './NginxHostWizard';
import { NginxVirtualHostsCard } from './NginxVirtualHostsCard';
import { useSharedJsonPollingQuery } from '@/lib/polling/useSharedJsonPollingQuery';

const ACTION_TIMEOUT_MS = 15_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNginxConfigTest(value: unknown): value is NginxConfigTest {
  return isRecord(value) && typeof value.success === 'boolean' && typeof value.output === 'string';
}

async function postNginxAction(
  url: string,
  fallbackError: string,
  signal: AbortSignal
): Promise<NginxConfigTest> {
  const res = await resilientFetch(url, {
    method: 'POST',
    timeout: ACTION_TIMEOUT_MS,
    signal,
  });
  const data = await safeJson<unknown>(res);
  if (!res.ok) {
    const apiError =
      isRecord(data) && typeof data.error === 'string' && data.error.trim().length > 0
        ? data.error
        : `${fallbackError} (HTTP ${res.status})`;
    throw new Error(apiError);
  }
  if (!isNginxConfigTest(data)) {
    throw new Error('Unexpected response format');
  }
  return data;
}

export default function NginxPage() {
  const {
    data: snapshot,
    error,
    loading,
    refreshing,
    refresh,
  } = useSharedJsonPollingQuery<NginxSnapshot>({
    key: 'nginx:hosts',
    url: '/api/modules/nginx',
    intervalMs: 15_000,
    staleTimeMs: 0,
  });
  const [testResult, setTestResult] = useState<NginxConfigTest | null>(null);
  const [testing, setTesting] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloadResult, setReloadResult] = useState<{ success: boolean; output: string } | null>(
    null
  );
  const testAbortRef = useRef<AbortController | null>(null);
  const reloadAbortRef = useRef<AbortController | null>(null);
  const activeControllersRef = useRef<Set<AbortController>>(new Set());

  useEffect(() => {
    const controllers = activeControllersRef.current;
    return () => {
      controllers.forEach((controller) => controller.abort());
      controllers.clear();
    };
  }, []);

  const runControlAction = async ({
    url,
    fallbackError,
    abortRef,
    setBusy,
    setResult,
    onSuccess,
  }: {
    url: string;
    fallbackError: string;
    abortRef: { current: AbortController | null };
    setBusy: (busy: boolean) => void;
    setResult: (result: NginxConfigTest | null) => void;
    onSuccess?: (result: NginxConfigTest) => void;
  }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    activeControllersRef.current.add(controller);

    setBusy(true);
    setResult(null);
    try {
      const data = await postNginxAction(url, fallbackError, controller.signal);
      if (abortRef.current !== controller || controller.signal.aborted) return;
      setResult(data);
      onSuccess?.(data);
    } catch (err) {
      if (isAbortError(err) || abortRef.current !== controller || controller.signal.aborted) {
        return;
      }
      setResult({
        success: false,
        output: err instanceof Error ? err.message : 'Request failed',
      });
    } finally {
      activeControllersRef.current.delete(controller);
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  };

  const handleTest = () =>
    runControlAction({
      url: '/api/modules/nginx/test',
      fallbackError: 'Config test failed',
      abortRef: testAbortRef,
      setBusy: setTesting,
      setResult: setTestResult,
    });

  const handleReload = () =>
    runControlAction({
      url: '/api/modules/nginx/reload',
      fallbackError: 'Reload failed',
      abortRef: reloadAbortRef,
      setBusy: setReloading,
      setResult: setReloadResult,
      onSuccess: (data) => {
        if (data.success) void refresh();
      },
    });

  if (loading && !snapshot) {
    return <PageSkeleton statCards={4} />;
  }

  if (!snapshot) {
    return (
      <Card className="border-destructive/30 bg-destructive/5">
        <CardContent
          role="alert"
          className="flex flex-col items-center justify-center py-12 text-center gap-3"
        >
          <AlertTriangle className="h-8 w-8 text-destructive" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-foreground">Unable to load Nginx status</p>
            <p className="text-xs text-muted-foreground mt-1">
              {error?.message || 'Nginx data is currently unavailable.'}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refresh()}
            className="min-h-[44px]"
          >
            <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm"
        >
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Failed to refresh Nginx status: {error.message}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw className={cn('w-3.5 h-3.5 mr-1.5', refreshing && 'animate-spin')} />
            Retry
          </Button>
        </div>
      )}
      {/* Status & Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div
                className={cn(
                  'w-10 h-10 rounded-lg flex items-center justify-center',
                  snapshot.status.running ? 'bg-success/10' : 'bg-destructive/10'
                )}
              >
                {snapshot.status.running ? (
                  <Play className="w-5 h-5 text-success" />
                ) : (
                  <XCircle className="w-5 h-5 text-destructive" />
                )}
              </div>
              <div>
                <p className="text-sm font-semibold">
                  {snapshot.status.running ? 'Running' : 'Stopped'}
                </p>
                <p className="text-xs text-muted-foreground">PID: {snapshot.status.pid ?? 'N/A'}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <Server className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-sm font-semibold">v{snapshot.status.version || 'N/A'}</p>
                <p className="text-xs text-muted-foreground">Nginx Version</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <Globe className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{snapshot.summary.totalVhosts}</p>
                <p className="text-xs text-muted-foreground">Virtual Hosts</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-warning/10 flex items-center justify-center">
                <Lock className="w-5 h-5 text-warning" />
              </div>
              <div>
                <p className="text-2xl font-bold">{snapshot.summary.sslVhosts}</p>
                <p className="text-xs text-muted-foreground">SSL Enabled</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Connections */}
      {snapshot.connections && (
        <Card className="border-border/60">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Server className="w-4 h-4 text-primary" />
              Live Connections
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="text-center p-3 rounded-lg bg-primary/5 border border-primary/10">
                <p className="text-2xl font-bold">{snapshot.connections.active}</p>
                <p className="text-xs text-muted-foreground">Active</p>
              </div>
              <div className="text-center p-3 rounded-lg bg-success/5 border border-success/10">
                <p className="text-2xl font-bold">{snapshot.connections.reading}</p>
                <p className="text-xs text-muted-foreground">Reading</p>
              </div>
              <div className="text-center p-3 rounded-lg bg-warning/5 border border-warning/10">
                <p className="text-2xl font-bold">{snapshot.connections.writing}</p>
                <p className="text-xs text-muted-foreground">Writing</p>
              </div>
              <div className="text-center p-3 rounded-lg bg-accent/50">
                <p className="text-2xl font-bold">{snapshot.connections.waiting}</p>
                <p className="text-xs text-muted-foreground">Waiting</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Controls */}
      <Card className="border-border/60">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Settings className="w-4 h-4 text-primary" />
            Controls
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="h-9 px-4 bg-secondary text-foreground border border-border rounded-lg text-sm font-medium hover:bg-accent disabled:opacity-50 transition-colors flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              {testing ? (
                <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle className="w-4 h-4" aria-hidden="true" />
              )}
              Test Config
            </button>
            <button
              type="button"
              onClick={handleReload}
              disabled={reloading}
              className="h-9 px-4 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 disabled:opacity-50 transition-colors flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              {reloading ? (
                <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
              )}
              Reload Nginx
            </button>
            <button
              type="button"
              onClick={() => void refresh()}
              className="h-9 px-4 bg-secondary text-foreground border border-border rounded-lg text-sm font-medium hover:bg-accent transition-colors flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              Refresh
            </button>
          </div>

          {testResult && (
            <div
              role={testResult.success ? 'status' : 'alert'}
              className={cn(
                'mt-3 rounded-lg border p-3',
                testResult.success
                  ? 'bg-success/5 border-success/20'
                  : 'bg-destructive/5 border-destructive/20'
              )}
            >
              <div className="flex items-center gap-2 mb-1">
                {testResult.success ? (
                  <CheckCircle className="w-4 h-4 text-success" aria-hidden="true" />
                ) : (
                  <XCircle className="w-4 h-4 text-destructive" aria-hidden="true" />
                )}
                <span className="text-sm font-medium">
                  {testResult.success ? 'Config test passed' : 'Config test failed'}
                </span>
              </div>
              <pre className="text-xs text-muted-foreground whitespace-pre-wrap max-h-24 overflow-y-auto">
                {testResult.output}
              </pre>
            </div>
          )}

          {reloadResult && (
            <div
              role={reloadResult.success ? 'status' : 'alert'}
              className={cn(
                'mt-3 rounded-lg border p-3',
                reloadResult.success
                  ? 'bg-success/5 border-success/20'
                  : 'bg-destructive/5 border-destructive/20'
              )}
            >
              <div className="flex items-center gap-2">
                {reloadResult.success ? (
                  <CheckCircle className="w-4 h-4 text-success" aria-hidden="true" />
                ) : (
                  <XCircle className="w-4 h-4 text-destructive" aria-hidden="true" />
                )}
                <span className="text-sm font-medium">{reloadResult.output}</span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <NginxHostWizard onCreated={() => void refresh()} />

      <NginxVirtualHostsCard virtualHosts={snapshot.virtualHosts} source={snapshot.source} />

      {/* Config Path */}
      {snapshot.status.configPath && (
        <div className="text-xs text-muted-foreground text-center">
          Config:{' '}
          <code className="font-mono bg-secondary px-1.5 py-0.5 rounded">
            {snapshot.status.configPath}
          </code>
        </div>
      )}
    </div>
  );
}
