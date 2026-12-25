'use client';

import type { ReactNode } from 'react';
import { RefreshCcw, Server } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export type ServerMonInstallSource = 'latest' | 'version' | 'source';

export interface ServerMonInstallFormProps {
  canInstall: boolean;
  busy: boolean;
  routeError: string | null;
  mongoUri: string;
  mongoError: string | null;
  port: number;
  skipMongo: boolean;
  createPublicRoute: boolean;
  routeDomain: string;
  installSource: ServerMonInstallSource;
  versionTarget: string;
  releaseBaseUrl: string;
  sourceRef: string;
  onMongoUriChange: (value: string) => void;
  onPortChange: (value: number) => void;
  onSkipMongoChange: (checked: boolean) => void;
  onCreatePublicRouteChange: (checked: boolean) => void;
  onRouteDomainChange: (value: string) => void;
  onInstallSourceChange: (value: ServerMonInstallSource) => void;
  onVersionTargetChange: (value: string) => void;
  onReleaseBaseUrlChange: (value: string) => void;
  onSourceRefChange: (value: string) => void;
  onStartInstall: () => void;
  onRecheck: () => void;
  logsPanel?: ReactNode;
}

function parseInstallSource(value: string): ServerMonInstallSource {
  if (value === 'version' || value === 'source') return value;
  return 'latest';
}

export function ServerMonInstallForm({
  canInstall,
  busy,
  routeError,
  mongoUri,
  mongoError,
  port,
  skipMongo,
  createPublicRoute,
  routeDomain,
  installSource,
  versionTarget,
  releaseBaseUrl,
  sourceRef,
  onMongoUriChange,
  onPortChange,
  onSkipMongoChange,
  onCreatePublicRouteChange,
  onRouteDomainChange,
  onInstallSourceChange,
  onVersionTargetChange,
  onReleaseBaseUrlChange,
  onSourceRefChange,
  onStartInstall,
  onRecheck,
  logsPanel,
}: ServerMonInstallFormProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Server className="h-4 w-4" aria-hidden="true" />
          Install ServerMon
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {routeError && (
          <div
            role="alert"
            className="rounded border border-destructive/30 p-3 text-sm text-destructive"
          >
            Public route: {routeError}
          </div>
        )}
        {!canInstall && (
          <div className="rounded border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
            The agent must be connected before ServerMon can be installed.
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <Input
            label="MongoDB URI"
            value={mongoUri}
            error={mongoError ?? undefined}
            placeholder="mongodb://host:27017/servermon"
            onChange={(event) => onMongoUriChange(event.target.value)}
          />
          <Input
            label="Port"
            type="number"
            value={port}
            onChange={(event) => onPortChange(Number(event.target.value) || 8912)}
          />
        </div>

        <div className="grid gap-3 rounded-lg border border-border p-3 md:grid-cols-2">
          <label className="space-y-1.5 text-sm">
            <span className="block font-medium text-foreground">ServerMon install source</span>
            <select
              aria-label="ServerMon install source"
              value={installSource}
              onChange={(event) => onInstallSourceChange(parseInstallSource(event.target.value))}
              className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="latest">Latest release artifact</option>
              <option value="version">Pinned release artifact</option>
              <option value="source">Build from source</option>
            </select>
          </label>
          {installSource === 'version' && (
            <Input
              label="ServerMon release version"
              value={versionTarget}
              placeholder="v0.1.1"
              onChange={(event) => onVersionTargetChange(event.target.value)}
            />
          )}
          {installSource === 'source' && (
            <Input
              label="ServerMon source ref"
              value={sourceRef}
              placeholder="main"
              onChange={(event) => onSourceRefChange(event.target.value)}
            />
          )}
          {installSource !== 'source' && (
            <div className="md:col-span-2">
              <Input
                label="ServerMon release base URL"
                value={releaseBaseUrl}
                placeholder="Optional mirror URL"
                onChange={(event) => onReleaseBaseUrlChange(event.target.value)}
              />
            </div>
          )}
        </div>

        <label className="flex min-h-[44px] items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={skipMongo}
            onChange={(event) => onSkipMongoChange(event.target.checked)}
            className="h-4 w-4"
          />
          Use remote MongoDB and skip local MongoDB install
        </label>

        <label className="flex min-h-[44px] items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={createPublicRoute}
            onChange={(event) => onCreatePublicRouteChange(event.target.checked)}
            className="h-4 w-4"
            aria-label="Create public route"
          />
          Create public route
        </label>

        {createPublicRoute && (
          <Input
            label="Route domain"
            value={routeDomain}
            onChange={(event) => onRouteDomainChange(event.target.value)}
          />
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={busy || !canInstall} loading={busy} onClick={onStartInstall}>
            Start install
          </Button>
          <Button variant="outline" disabled={busy} onClick={onRecheck}>
            <RefreshCcw className="h-4 w-4" aria-hidden="true" />
            Recheck
          </Button>
        </div>

        {logsPanel}
      </CardContent>
    </Card>
  );
}
