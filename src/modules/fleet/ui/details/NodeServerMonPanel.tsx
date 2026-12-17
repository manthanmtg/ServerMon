'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, RefreshCcw, RotateCw, Server } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { OperationLogViewer } from '@/components/operations/OperationLogViewer';
import { useToast } from '@/components/ui/toast';
import { ExposeServiceWizard } from './exposeService/ExposeServiceWizard';
import { DatabaseHostingPanel } from './DatabaseHostingPanel';
import { INITIAL_FORM } from './exposeService/schema';

interface ServerMonStatus {
  installed: boolean;
  serviceName: string;
  serviceState: string;
  serviceEnabled: boolean | 'unknown';
  port: number;
  installDir?: string;
  healthUrl: string;
  healthStatus: string;
  lastCheckedAt?: string | null;
  lastError?: string;
}

interface RouteIntent {
  name: string;
  slug: string;
  domain: string;
  nodeId: string;
  proxyRuleName: string;
  target: { localIp: string; localPort: number; protocol: 'http' };
  tlsEnabled: boolean;
  tlsProvider: 'letsencrypt';
  accessMode: 'servermon_auth';
  websocketEnabled: boolean;
  compression: boolean;
  timeoutSeconds: number;
  maxBodyMb: number;
}

interface ServerMonRoute {
  _id: string;
  domain: string;
  status: string;
  healthStatus?: string;
  tlsEnabled?: boolean;
  lastError?: string;
}

interface ServerMonResponse {
  servermon: ServerMonStatus;
  node: { _id: string; name: string; slug: string; tunnelStatus: string; status?: string };
  canInstall: boolean;
  route: ServerMonRoute | null;
  defaultRouteIntent: RouteIntent;
}

type ServerMonInstallSource = 'latest' | 'version' | 'source';

interface InstallLogEvent {
  _id: string;
  createdAt?: string;
  service?: string;
  level: string;
  eventType: string;
  message: string;
  metadata?: { commandId?: unknown };
}

function publicRouteUrl(route: ServerMonRoute): string {
  return `${route.tlsEnabled === false ? 'http' : 'https'}://${route.domain}`;
}

function statusVariant(status: string): 'default' | 'outline' | 'secondary' | 'destructive' {
  if (status === 'running' || status === 'healthy' || status === 'active') return 'default';
  if (status === 'failed' || status === 'unhealthy' || status === 'down') return 'destructive';
  return 'outline';
}

function isInstallEvent(event: InstallLogEvent): boolean {
  return (
    event.eventType === 'servermon.install_queued' ||
    event.eventType.startsWith('servermon.install.') ||
    event.eventType === 'servermon.update_queued' ||
    event.eventType.startsWith('servermon.update.')
  );
}

function isTerminalInstallEvent(event: InstallLogEvent): boolean {
  return (
    event.eventType === 'servermon.install.succeeded' ||
    event.eventType === 'servermon.install.failed' ||
    event.eventType === 'servermon.update.succeeded' ||
    event.eventType === 'servermon.update.failed'
  );
}

function logEventTime(event: InstallLogEvent): number {
  if (!event.createdAt) return 0;
  const time = new Date(event.createdAt).getTime();
  return Number.isFinite(time) ? time : 0;
}

export function shouldReplaceInstallLogs(
  current: InstallLogEvent[],
  next: InstallLogEvent[]
): boolean {
  if (current.length !== next.length) return true;
  return current.some((event, index) => {
    const nextEvent = next[index];
    return (
      event._id !== nextEvent._id ||
      event.createdAt !== nextEvent.createdAt ||
      event.service !== nextEvent.service ||
      event.level !== nextEvent.level ||
      event.eventType !== nextEvent.eventType ||
      event.message !== nextEvent.message ||
      event.metadata?.commandId !== nextEvent.metadata?.commandId
    );
  });
}

export function NodeServerMonPanel({ nodeId }: { nodeId: string }) {
  const { toast } = useToast();
  const [data, setData] = useState<ServerMonResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mongoUri, setMongoUri] = useState('');
  const [mongoError, setMongoError] = useState<string | null>(null);
  const [port, setPort] = useState(8912);
  const [skipMongo, setSkipMongo] = useState(true);
  const [createPublicRoute, setCreatePublicRoute] = useState(false);
  const [routeDomain, setRouteDomain] = useState('');
  const [installSource, setInstallSource] = useState<ServerMonInstallSource>('latest');
  const [versionTarget, setVersionTarget] = useState('v0.1.1');
  const [releaseBaseUrl, setReleaseBaseUrl] = useState('');
  const [sourceRef, setSourceRef] = useState('main');
  const [installLogStartedAt, setInstallLogStartedAt] = useState<string | null>(null);
  const [installCommandId, setInstallCommandId] = useState<string | null>(null);
  const [installLogs, setInstallLogs] = useState<InstallLogEvent[]>([]);
  const [installLogsError, setInstallLogsError] = useState<string | null>(null);
  const [installLogPolling, setInstallLogPolling] = useState(false);
  const [showRouteWizard, setShowRouteWizard] = useState(false);

  const load = useCallback(async (): Promise<ServerMonResponse | null> => {
    try {
      const res = await fetch(`/api/fleet/nodes/${nodeId}/servermon`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as ServerMonResponse;
      setData(body);
      setRouteDomain((prev) => prev || body.defaultRouteIntent.domain);
      setPort((prev) => prev || body.defaultRouteIntent.target.localPort);
      setError(null);
      return body;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load ServerMon status';
      setError(message);
      return null;
    }
  }, [nodeId]);

  const loadInstallLogs = useCallback(
    async (startedAt = installLogStartedAt, commandId = installCommandId) => {
      if (!startedAt) return;
      try {
        const params = new URLSearchParams({
          nodeId,
          since: startedAt,
          limit: '100',
        });
        const res = await fetch(`/api/fleet/logs?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { events?: InstallLogEvent[] };
        const events = (body.events ?? [])
          .filter((event) => {
            if (!isInstallEvent(event)) return false;
            const eventCommandId = event.metadata?.commandId;
            return !commandId || !eventCommandId || eventCommandId === commandId;
          })
          .sort((a, b) => logEventTime(a) - logEventTime(b));
        setInstallLogs((current) => (shouldReplaceInstallLogs(current, events) ? events : current));
        setInstallLogsError(null);
        if (events.some(isTerminalInstallEvent)) {
          setInstallLogPolling(false);
          void load();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to load install logs';
        setInstallLogsError(message);
      }
    },
    [installCommandId, installLogStartedAt, load, nodeId]
  );

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const body = await load();
      if (cancelled || !body) return;
    };
    void run();
    const interval = setInterval(() => void run(), 15000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [load]);

  useEffect(() => {
    if (!installLogPolling || !installLogStartedAt) return;
    let cancelled = false;
    const run = async () => {
      if (!cancelled) await loadInstallLogs();
    };
    void run();
    const interval = setInterval(() => {
      void run();
    }, 2500);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [installLogPolling, installLogStartedAt, loadInstallLogs]);

  const queueRecheck = async () => {
    setBusy(true);
    try {
      await fetch(`/api/fleet/nodes/${nodeId}/servermon/recheck`, { method: 'POST' });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const queueRestart = async () => {
    setBusy(true);
    try {
      await fetch(`/api/fleet/nodes/${nodeId}/servermon/restart`, { method: 'POST' });
      toast({
        title: 'Restart queued',
        description: 'The agent will restart ServerMon shortly.',
        variant: 'default',
      });
    } finally {
      setBusy(false);
    }
  };

  const queueUpdate = async () => {
    setBusy(true);
    const startedAt = new Date().toISOString();
    setInstallLogStartedAt(startedAt);
    setInstallCommandId(null);
    setInstallLogs([]);
    setInstallLogsError(null);
    setInstallLogPolling(true);
    try {
      const res = await fetch(`/api/fleet/nodes/${nodeId}/servermon/update`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ installMode: 'source', sourceRef: 'main' }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        commandId?: string;
      };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      const commandId = typeof body.commandId === 'string' ? body.commandId : null;
      setInstallCommandId(commandId);
      toast({
        title: 'Update queued',
        description: 'The agent will update ServerMon from main on its next heartbeat.',
        variant: 'success',
      });
      await loadInstallLogs(startedAt, commandId);
    } catch (err) {
      setInstallLogPolling(false);
      toast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to queue update',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const retryRoute = async (routeId: string) => {
    setBusy(true);
    setRouteError(null);
    try {
      const res = await fetch(`/api/fleet/routes/${routeId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        route?: ServerMonRoute;
      };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      if (body.route && body.route.status !== 'active' && body.route.lastError) {
        setRouteError(body.route.lastError);
      }
      await load();
    } catch (err) {
      setRouteError(err instanceof Error ? err.message : 'Unable to retry public route');
    } finally {
      setBusy(false);
    }
  };

  const startInstall = async () => {
    setMongoError(null);
    if (!mongoUri.trim()) {
      setMongoError('MongoDB URI is required');
      return;
    }
    setBusy(true);
    const startedAt = new Date().toISOString();
    setInstallLogStartedAt(startedAt);
    setInstallCommandId(null);
    setInstallLogs([]);
    setInstallLogsError(null);
    setInstallLogPolling(true);
    try {
      const res = await fetch(`/api/fleet/nodes/${nodeId}/servermon/install`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mongoUri,
          port,
          skipMongo,
          allowRoot: true,
          installMode: installSource === 'source' ? 'source' : 'release',
          versionTarget: installSource === 'version' ? versionTarget : 'latest',
          releaseBaseUrl:
            installSource !== 'source' && releaseBaseUrl.trim() ? releaseBaseUrl.trim() : undefined,
          sourceRef: installSource === 'source' ? sourceRef : undefined,
          createPublicRoute,
          routeDomain: createPublicRoute ? routeDomain : undefined,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        commandId?: string;
        routeIntent?: RouteIntent | null;
        routeError?: string;
      };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      const commandId = typeof body.commandId === 'string' ? body.commandId : null;
      setInstallCommandId(commandId);
      toast({
        title: 'Install queued',
        description: 'The agent will start the ServerMon installer on its next heartbeat.',
        variant: 'success',
      });
      if (body.routeError) {
        toast({
          title: 'Public route needs attention',
          description: body.routeError,
          variant: 'destructive',
        });
        setRouteError(body.routeError);
      }
      await loadInstallLogs(startedAt, commandId);
    } catch (err) {
      setInstallLogPolling(false);
      toast({
        title: 'Install failed',
        description: err instanceof Error ? err.message : 'Unable to queue install',
        variant: 'destructive',
      });
      setError(err instanceof Error ? err.message : 'Unable to queue install');
    } finally {
      setBusy(false);
    }
  };

  if (!data && !error) {
    return (
      <div className="flex justify-center py-12">
        <Spinner />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div
        role="alert"
        className="rounded border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
      >
        {error}
      </div>
    );
  }

  if (!data) return null;
  const { servermon, route } = data;
  const offline = data.node.status === 'offline';

  if (servermon.installed) {
    return (
      <div className="space-y-4">
        {routeError && (
          <div
            role="alert"
            className="rounded border border-destructive/30 p-3 text-sm text-destructive"
          >
            Public route: {routeError}
          </div>
        )}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Server className="h-4 w-4" aria-hidden="true" />
              ServerMon on this node
            </CardTitle>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={busy || offline} onClick={queueRecheck}>
                <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Recheck
              </Button>
              <Button variant="outline" size="sm" disabled={busy || offline} onClick={queueRestart}>
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                Restart
              </Button>
              <Button
                variant={servermon.healthStatus === 'unhealthy' ? 'default' : 'outline'}
                size="sm"
                disabled={busy || offline}
                onClick={queueUpdate}
              >
                Update from source
              </Button>
            </div>
          </CardHeader>
          {offline && (
            <div className="px-6 text-sm text-muted-foreground">
              The agent is offline; current service and route status are unavailable.
            </div>
          )}
          <CardContent className="grid gap-3 md:grid-cols-4">
            <StatusCell label="Service">
              <Badge variant={offline ? 'outline' : statusVariant(servermon.serviceState)}>
                {offline ? 'unknown' : servermon.serviceState}
              </Badge>
            </StatusCell>
            <StatusCell label="Health">
              <Badge variant={offline ? 'outline' : statusVariant(servermon.healthStatus)}>
                {offline ? 'unknown' : servermon.healthStatus}
              </Badge>
            </StatusCell>
            <StatusCell label="Local port">{servermon.port}</StatusCell>
            <StatusCell label="Enabled">
              {servermon.serviceEnabled === 'unknown'
                ? 'unknown'
                : servermon.serviceEnabled
                  ? 'yes'
                  : 'no'}
            </StatusCell>
          </CardContent>
          {!offline && servermon.lastError && (
            <div className="space-y-1 px-6 pb-4 text-sm text-destructive">
              <div>Health check: {servermon.lastError}</div>
              {servermon.lastError.includes('401') && (
                <div className="text-xs text-muted-foreground">
                  This node may be running an older ServerMon release where health endpoints require
                  authentication. Click &quot;Update from source&quot; to upgrade it to{' '}
                  <code>main</code>.
                </div>
              )}
            </div>
          )}
        </Card>

        <DatabaseHostingPanel key={nodeId} nodeId={nodeId} />
        {installLogStartedAt && (
          <InstallLogsPanel
            logs={installLogs}
            error={installLogsError}
            polling={installLogPolling}
          />
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Public Route</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {route ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-mono text-xs">{route.domain}</div>
                    <div className="mt-1 flex gap-2">
                      <Badge variant={offline ? 'outline' : statusVariant(route.status)}>
                        {offline ? 'unknown' : route.status}
                      </Badge>
                      {!offline && route.healthStatus && (
                        <Badge variant={statusVariant(route.healthStatus)}>
                          {route.healthStatus}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {route.status !== 'active' && route.status !== 'disabled' && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void retryRoute(route._id)}
                      >
                        <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        Retry route
                      </Button>
                    )}
                    <a
                      href={publicRouteUrl(route)}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Open ServerMon public route"
                      className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-accent"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      Open ServerMon
                    </a>
                  </div>
                </div>
                {!offline && route.status !== 'active' && route.lastError && (
                  <div className="rounded border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
                    {route.lastError}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-muted-foreground">
                  No ServerMon public route is configured.
                </div>
                <Button variant="outline" onClick={() => setShowRouteWizard(true)}>
                  Add public route
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
        {showRouteWizard && (
          <ExposeServiceWizard
            nodeId={nodeId}
            initialForm={{
              ...INITIAL_FORM,
              ...data.defaultRouteIntent,
              domainMode: 'custom',
              createNewProxyRule: true,
            }}
            onCancel={() => setShowRouteWizard(false)}
            onCreated={() => {
              setShowRouteWizard(false);
              void load();
            }}
          />
        )}
      </div>
    );
  }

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
        {!data.canInstall && (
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
            onChange={(event) => setMongoUri(event.target.value)}
          />
          <Input
            label="Port"
            type="number"
            value={port}
            onChange={(event) => setPort(Number(event.target.value) || 8912)}
          />
        </div>

        <div className="grid gap-3 rounded-lg border border-border p-3 md:grid-cols-2">
          <label className="space-y-1.5 text-sm">
            <span className="block font-medium text-foreground">ServerMon install source</span>
            <select
              aria-label="ServerMon install source"
              value={installSource}
              onChange={(event) => setInstallSource(event.target.value as ServerMonInstallSource)}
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
              onChange={(event) => setVersionTarget(event.target.value)}
            />
          )}
          {installSource === 'source' && (
            <Input
              label="ServerMon source ref"
              value={sourceRef}
              placeholder="main"
              onChange={(event) => setSourceRef(event.target.value)}
            />
          )}
          {installSource !== 'source' && (
            <div className="md:col-span-2">
              <Input
                label="ServerMon release base URL"
                value={releaseBaseUrl}
                placeholder="Optional mirror URL"
                onChange={(event) => setReleaseBaseUrl(event.target.value)}
              />
            </div>
          )}
        </div>

        <label className="flex min-h-[44px] items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={skipMongo}
            onChange={(event) => setSkipMongo(event.target.checked)}
            className="h-4 w-4"
          />
          Use remote MongoDB and skip local MongoDB install
        </label>

        <label className="flex min-h-[44px] items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={createPublicRoute}
            onChange={(event) => setCreatePublicRoute(event.target.checked)}
            className="h-4 w-4"
            aria-label="Create public route"
          />
          Create public route
        </label>

        {createPublicRoute && (
          <Input
            label="Route domain"
            value={routeDomain}
            onChange={(event) => setRouteDomain(event.target.value)}
          />
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={busy || !data.canInstall} loading={busy} onClick={startInstall}>
            Start install
          </Button>
          <Button variant="outline" disabled={busy} onClick={queueRecheck}>
            <RefreshCcw className="h-4 w-4" aria-hidden="true" />
            Recheck
          </Button>
        </div>

        {installLogStartedAt && (
          <InstallLogsPanel
            logs={installLogs}
            error={installLogsError}
            polling={installLogPolling}
          />
        )}
      </CardContent>
    </Card>
  );
}

function StatusCell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-2 text-sm font-medium">{children}</div>
    </div>
  );
}

function InstallLogsPanel({
  logs,
  error,
  polling,
}: {
  logs: InstallLogEvent[];
  error: string | null;
  polling: boolean;
}) {
  const lastEvent = logs.at(-1);
  const status = polling
    ? 'running'
    : lastEvent?.eventType === 'servermon.install.succeeded'
      ? 'succeeded'
      : lastEvent?.eventType === 'servermon.install.failed'
        ? 'failed'
        : 'queued';
  const output = logs
    .map((event) => {
      const time = event.createdAt ? new Date(event.createdAt).toLocaleTimeString() : '--:--:--';
      return `[${time}] [${event.level.toUpperCase()}] ${event.eventType}\n${event.message}`;
    })
    .join('\n');

  return (
    <div className="rounded-lg border border-border bg-muted/20">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="text-sm font-medium">Install logs</div>
        <Badge variant={polling ? 'default' : 'outline'}>{polling ? 'running' : 'complete'}</Badge>
      </div>
      <div className="p-3">
        <OperationLogViewer
          output={output}
          status={status}
          label="ServerMon install output"
          error={error}
          emptyMessage="Waiting for agent output..."
          downloadableFilename="servermon-install.log"
          maxHeightClassName="max-h-72"
        />
      </div>
    </div>
  );
}
