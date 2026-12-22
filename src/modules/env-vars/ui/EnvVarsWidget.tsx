'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyRound, LoaderCircle, RefreshCw, Shield } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';

const ENV_VARS_WIDGET_TIMEOUT_MS = 8000;
const ENV_VARS_WIDGET_REQUEST_OPTIONS = {
  cache: 'no-store' as const,
  timeout: ENV_VARS_WIDGET_TIMEOUT_MS,
  retries: 1,
  retryDelay: 250,
  retryOnStatuses: [502, 503, 504],
};

interface EnvVarsWidgetSummary {
  platform: string;
  persistentCount: number;
  sessionCount: number;
  userFile: string | null;
}

function parseEnvVarsWidgetSummary(payload: unknown): EnvVarsWidgetSummary | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const candidate = payload as {
    platform?: unknown;
    persistent?: unknown;
    session?: unknown;
    target?: unknown;
  };

  if (!Array.isArray(candidate.persistent) || !Array.isArray(candidate.session)) {
    return null;
  }

  let userFile: string | null = null;
  if (candidate.target !== undefined) {
    if (!candidate.target || typeof candidate.target !== 'object') {
      return null;
    }
    const targetUserFile = (candidate.target as { userFile?: unknown }).userFile;
    if (
      targetUserFile !== undefined &&
      targetUserFile !== null &&
      typeof targetUserFile !== 'string'
    ) {
      return null;
    }
    userFile =
      typeof targetUserFile === 'string' && targetUserFile.length > 0 ? targetUserFile : null;
  }

  return {
    platform:
      typeof candidate.platform === 'string' && candidate.platform.trim().length > 0
        ? candidate.platform
        : 'unknown',
    persistentCount: candidate.persistent.length,
    sessionCount: candidate.session.length,
    userFile,
  };
}

function getEnvVarsWidgetErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.toLowerCase().includes('timed out')) {
    return 'Loading environment variables timed out. Retry to try again.';
  }
  return 'Retry to try loading the environment variable summary again.';
}

export default function EnvVarsWidget() {
  const [summary, setSummary] = useState<EnvVarsWidgetSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadSummary = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMessage(null);

    try {
      const response = await resilientFetch('/api/modules/env-vars', {
        ...ENV_VARS_WIDGET_REQUEST_OPTIONS,
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Env vars endpoint responded with ${response.status}`);
      }

      const payload = await safeJson<unknown>(response);
      const parsed = parseEnvVarsWidgetSummary(payload);
      if (!parsed) {
        throw new Error('Received invalid environment variables payload');
      }

      if (!controller.signal.aborted) {
        setSummary(parsed);
        setErrorMessage(null);
      }
    } catch (error: unknown) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }

      setSummary(null);
      setErrorMessage(getEnvVarsWidgetErrorMessage(error));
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
    void loadSummary();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadSummary]);

  if (loading) {
    return (
      <Card className="border-border/60">
        <CardContent
          role="status"
          aria-label="Loading environment variables"
          className="flex items-center justify-center py-12"
        >
          <LoaderCircle className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
        </CardContent>
      </Card>
    );
  }

  if (errorMessage) {
    return (
      <Card className="border-border/60">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
              EnvVars
            </CardTitle>
            <Badge variant="outline" className="text-[10px]">
              unavailable
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
          >
            <p className="font-medium">Environment variable summary is unavailable.</p>
            <p className="mt-1 text-xs text-muted-foreground">{errorMessage}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3 min-h-[44px] gap-1.5 text-foreground"
              onClick={() => void loadSummary()}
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
            <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
            EnvVars
          </CardTitle>
          <Badge variant="outline" className="text-[10px]">
            {summary?.platform ?? 'unknown'}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-border/50 bg-accent/20 p-3">
            <p className="text-xl font-bold tabular-nums">{summary?.persistentCount ?? 0}</p>
            <p className="text-[10px] uppercase text-muted-foreground">Saved</p>
          </div>
          <div className="rounded-lg border border-border/50 bg-accent/20 p-3">
            <p className="text-xl font-bold tabular-nums">{summary?.sessionCount ?? 0}</p>
            <p className="text-[10px] uppercase text-muted-foreground">Env command</p>
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-muted/20 p-2 text-xs">
          <Shield className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="truncate">{summary?.userFile ?? 'OS user environment'}</span>
        </div>
      </CardContent>
    </Card>
  );
}
