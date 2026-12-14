'use client';
import { proxyConfig, proxyConfigKey } from '@/lib/fleet/proxyConfig';
import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Badge } from '@/components/ui/badge';

const MotionCard = motion.create('div');

interface ProxyRule {
  name: string;
  type: 'tcp' | 'http' | 'https' | 'udp' | 'stcp' | 'xtcp';
  subdomain?: string;
  localIp: string;
  localPort: number;
  remotePort?: number;
  customDomains?: string[];
  enabled: boolean;
  status?: string;
  lastError?: string;
}

interface ServerMonBridgeRouteCandidate {
  id: string;
  kind: 'servermon' | 'database' | 'app' | 'service';
  name: string;
  status: 'running' | 'stopped' | 'failed' | 'unknown';
  target: {
    localIp: string;
    localPort: number;
    protocol: 'http' | 'https' | 'tcp';
  };
  route: {
    eligible: boolean;
    proxyRuleName: string;
  };
  metadata?: {
    database?: {
      engine?: 'mongo' | 'postgres' | 'mysql';
    };
  };
}

interface NodeDetail {
  computedStatus?: string;
  tunnelStatus?: string;
  capabilities?: { terminal?: boolean };
  terminalProxy?: { status?: string; lastError?: string };
  pendingCommands?: { command: string }[];
  proxyRules?: ProxyRule[];
  servermonBridge?: {
    routeCandidates?: ServerMonBridgeRouteCandidate[];
  };
}

function proxyRuleMatchesCandidate(rule: ProxyRule, candidate: ServerMonBridgeRouteCandidate) {
  return (
    rule.name === candidate.route.proxyRuleName ||
    (rule.type === candidate.target.protocol &&
      rule.localIp === candidate.target.localIp &&
      rule.localPort === candidate.target.localPort)
  );
}

function buildProxySuggestions(
  node: NodeDetail,
  rules: ProxyRule[]
): ServerMonBridgeRouteCandidate[] {
  return (node.servermonBridge?.routeCandidates ?? []).filter(
    (candidate) =>
      candidate.kind === 'database' &&
      candidate.status === 'running' &&
      candidate.route.eligible &&
      candidate.target.protocol === 'tcp' &&
      !rules.some((rule) => proxyRuleMatchesCandidate(rule, candidate))
  );
}

function allocateRemotePort(rules: ProxyRule[]): number {
  const used = new Set(
    rules.map((rule) => rule.remotePort).filter((port): port is number => !!port)
  );
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const port = Math.floor(Math.random() * 10000) + 9000;
    if (!used.has(port)) return port;
  }
  for (let port = 9000; port < 19000; port += 1) {
    if (!used.has(port)) return port;
  }
  return 19000;
}

export function ProxyRuleTable({ nodeId, active = true }: { nodeId: string; active?: boolean }) {
  return <ProxyEditor key={nodeId} nodeId={nodeId} active={active} />;
}

function ProxyEditor({ nodeId, active }: { nodeId: string; active: boolean }) {
  const [draft, setDraft] = useState<{ rules: ProxyRule[]; base: string } | null>(null);
  const [nodeDetail, setNodeDetail] = useState<NodeDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const generation = useRef(0);
  const persisted = nodeDetail?.proxyRules ?? [];
  const rules = draft?.rules ?? nodeDetail?.proxyRules;
  const key = proxyConfigKey(persisted);
  const conflict = !!draft && draft.base !== key;
  const setRules = (next: ProxyRule[]) => {
    setDraft(proxyConfigKey(next) === key ? null : { rules: next, base: draft?.base ?? key });
    setError(null);
    setSaved(false);
  };

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const current = generation.current;
      try {
        const res = await fetch('/api/fleet/nodes/' + nodeId, { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (cancelled || generation.current !== current) return;
        const node = data.node ?? data;
        setNodeDetail({
          ...node,
          proxyRules: node.proxyRules ?? [],
          computedStatus: data.computedStatus,
        });
        setLoadError(null);
      } catch (e) {
        if (!cancelled && current === generation.current)
          setLoadError(
            'Could not refresh proxy status. Retrying in 5 seconds. ' + (e as Error).message
          );
      } finally {
        if (!cancelled) timer = setTimeout(load, 5000);
      }
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [nodeId, active]);

  const persist = async (next: ProxyRule[]) => {
    if (saving || conflict) return;
    generation.current++;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/fleet/nodes/' + nodeId, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          proxyRules: next.map(proxyConfig),
          previousProxyConfig: key,
          applyProxyRules: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const issue = data.details?.[0];
        throw new Error(
          issue
            ? issue.path.join('.') + ' — ' + issue.message
            : (data.message ?? data.error ?? 'HTTP ' + res.status)
        );
      }
      if (
        !Array.isArray(data.node?.proxyRules) ||
        proxyConfigKey(data.node.proxyRules) !== proxyConfigKey(next)
      ) {
        throw new Error('The hub returned different rules. Review Public Routes before retrying.');
      }
      setNodeDetail((previous) => ({ ...previous, ...data.node }));
      setSaved(true);
      setDraft(null);
      setLoadError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      generation.current++;
      setSaving(false);
    }
  };

  const retrySync = async () => {
    generation.current++;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/fleet/nodes/' + nodeId, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ retryProxySync: true }),
      });
      if (!response.ok) throw new Error('Could not queue sync. HTTP ' + response.status);
      setNodeDetail((node) => ({ ...node, pendingCommands: [{ command: 'reconcile' }] }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      generation.current++;
      setSaving(false);
    }
  };

  const add = () => {
    const list = rules ?? [];
    const next: ProxyRule[] = [
      ...list,
      {
        name: `rule-${list.length + 1}`,
        type: 'tcp',
        localIp: '127.0.0.1',
        localPort: 8001,
        customDomains: [],
        enabled: true,
      },
    ];
    setRules(next);
  };

  const addSuggestion = (candidate: ServerMonBridgeRouteCandidate) => {
    const list = rules ?? [];
    const next: ProxyRule[] = [
      ...list,
      {
        name: candidate.route.proxyRuleName,
        type: 'tcp',
        localIp: candidate.target.localIp,
        localPort: candidate.target.localPort,
        remotePort: allocateRemotePort(list),
        customDomains: [],
        enabled: true,
        status: 'disabled',
      },
    ];
    setRules(next);
  };

  const update = (i: number, patch: Partial<ProxyRule>) => {
    if (!rules) return;
    const next = rules.map((r, idx) => (idx === i ? { ...r, ...patch } : r));
    setRules(next);
  };

  const remove = (i: number) => {
    if (!rules) return;
    const next = rules.filter((_, idx) => idx !== i);
    setRules(next);
  };

  const proxySuggestions = useMemo(
    () => (nodeDetail && rules ? buildProxySuggestions(nodeDetail, rules) : []),
    [nodeDetail, rules]
  );

  if (!rules && loadError) return <p role="alert">{loadError}</p>;
  if (!rules)
    return (
      <div className="flex justify-center py-12">
        <Spinner />
      </div>
    );

  const queued = nodeDetail?.pendingCommands?.some((c) => c.command === 'reconcile');
  const offline = ['offline', 'unpaired', 'disabled'].includes(nodeDetail?.computedStatus ?? '');
  const automatic =
    nodeDetail?.capabilities?.terminal !== false &&
    !persisted.some(
      (r) => r.name === 'terminal-bridge' || (r.name === 'terminal' && r.type === 'tcp')
    );
  const statusFor = (status?: string) =>
    offline
      ? 'Agent offline'
      : queued
        ? 'Queued'
        : nodeDetail?.tunnelStatus && nodeDetail.tunnelStatus !== 'connected'
          ? 'Tunnel ' + nodeDetail.tunnelStatus
          : !status || status === 'disabled'
            ? 'Awaiting agent'
            : status.replaceAll('_', ' ');
  const pending =
    persisted.some((rule) => rule.enabled && rule.status !== 'active') ||
    (automatic && nodeDetail?.terminalProxy?.status !== 'active');
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap gap-2 items-center justify-between">
        <CardTitle>Proxy Rules</CardTitle>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" type="button" onClick={add} disabled={saving}>
            Add rule
          </Button>
          <Button
            type="button"
            onClick={() => persist(rules)}
            disabled={!draft || saving || conflict}
            loading={saving && !!draft}
          >
            {saving && draft ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm font-medium">
            {saving
              ? draft
                ? 'Saving changes…'
                : 'Requesting sync…'
              : conflict
                ? 'Saved rules changed elsewhere. Discard your draft to load the latest rules.'
                : draft
                  ? 'Unsaved changes'
                  : saved
                    ? 'Saved to hub'
                    : 'No unsaved changes'}
          </p>
          {draft && (
            <Button variant="outline" disabled={saving} onClick={() => setRules(persisted)}>
              Discard changes
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {draft
            ? 'Saving sends these rules to the agent and briefly restarts the tunnel. Removing a rule also disables linked public routes.'
            : offline
              ? 'Saved rules will sync when the agent reconnects.'
              : queued
                ? 'Waiting for the next agent heartbeat. Status updates automatically.'
                : pending
                  ? 'The agent usually reports within a minute. Check Logs if a proxy stays unavailable.'
                  : 'Agent status refreshes automatically.'}
        </p>
        {!draft && !queued && !offline && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={saving} onClick={retrySync}>
              Retry sync
            </Button>
            <span className="text-xs text-muted-foreground">
              If a connection fails, reapply the saved rules. This briefly restarts the tunnel.
            </span>
          </div>
        )}
        {automatic && (
          <div className="rounded-md bg-muted/40 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <strong>Automatic terminal bridge</strong>
              <Badge variant="outline">{statusFor(nodeDetail?.terminalProxy?.status)}</Badge>
            </div>
            <p className="mt-1 text-muted-foreground">
              Fleet sets up terminal access automatically. No manual rule is needed.
            </p>
            {nodeDetail?.terminalProxy?.lastError && (
              <p className="text-destructive">{nodeDetail.terminalProxy.lastError}</p>
            )}
          </div>
        )}
        {loadError && <p role="alert">{loadError}</p>}
        {error && (
          <div
            role="alert"
            className="rounded border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive"
          >
            {error}
          </div>
        )}
        <fieldset disabled={saving} className="min-w-0 space-y-3">
          {rules.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No proxy rules yet. Add one to expose a local service.
            </p>
          )}
          {proxySuggestions.length > 0 && (
            <section className="space-y-2 rounded border border-border bg-muted/20 p-3">
              <div>
                <h4 className="text-sm font-medium">Detected proxy candidates</h4>
                <p className="text-xs text-muted-foreground">
                  Databases reported by the agent bridge can be added as raw TCP proxy rules.
                </p>
              </div>
              <div className="grid gap-2">
                {proxySuggestions.map((candidate) => (
                  <MotionCard
                    whileHover={{ y: -1 }}
                    whileTap={{ y: 0 }}
                    key={candidate.id}
                    transition={{ type: 'spring', stiffness: 300, damping: 22, mass: 0.5 }}
                    className="flex flex-col gap-2 rounded border border-border bg-card p-2 transition-all duration-200 hover:border-primary/70 hover:bg-card/80 md:flex-row md:items-center md:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{candidate.name}</span>
                        {candidate.metadata?.database?.engine && (
                          <Badge variant="outline">{candidate.metadata.database.engine}</Badge>
                        )}
                      </div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {candidate.target.localIp}:{candidate.target.localPort}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      type="button"
                      onClick={() => addSuggestion(candidate)}
                      aria-label={`Add proxy for ${candidate.name}`}
                      className="shrink-0"
                    >
                      Add proxy
                    </Button>
                  </MotionCard>
                ))}
              </div>
            </section>
          )}
          {rules.map((r, i) => {
            const current = persisted.find((rule) => rule.name === r.name);
            const edited = !current || proxyConfigKey([r]) !== proxyConfigKey([current]);
            return (
              <MotionCard
                key={i}
                whileHover={{ y: -1 }}
                whileTap={{ y: 0 }}
                transition={{ type: 'spring', stiffness: 280, damping: 24, mass: 0.5 }}
                className="rounded border border-border p-2 space-y-2 transition-all duration-200 hover:border-primary/50 hover:bg-card/50 hover:shadow-sm"
                data-testid={`proxy-rule-${i}`}
              >
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
                  <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
                    <span>Name</span>
                    <Input
                      value={r.name}
                      onChange={(e) => update(i, { name: e.target.value })}
                      placeholder="name"
                      aria-label={`Rule ${i + 1} name`}
                    />
                  </label>
                  <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
                    <span>Protocol</span>
                    <select
                      value={r.type}
                      onChange={(e) => update(i, { type: e.target.value as ProxyRule['type'] })}
                      aria-label={`Rule ${i + 1} type`}
                      className="h-10 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    >
                      {(['tcp', 'http', 'https', 'udp', 'stcp', 'xtcp'] as const).map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
                    <span>Local IP</span>
                    <Input
                      value={r.localIp}
                      onChange={(e) => update(i, { localIp: e.target.value })}
                      placeholder="127.0.0.1"
                      aria-label={`Rule ${i + 1} local IP`}
                    />
                  </label>
                  <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
                    <span>Local port</span>
                    <Input
                      type="number"
                      value={r.localPort}
                      onChange={(e) => update(i, { localPort: Number(e.target.value) })}
                      placeholder="local port"
                      aria-label={`Rule ${i + 1} local port`}
                    />
                  </label>
                  <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
                    <span>Remote port</span>
                    <Input
                      type="number"
                      value={r.remotePort ?? ''}
                      onChange={(e) =>
                        update(i, {
                          remotePort: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      placeholder="remote port"
                      aria-label={`Rule ${i + 1} remote port`}
                    />
                  </label>
                  <div className="grid">
                    <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
                      <span>Subdomain</span>
                      <Input
                        value={r.subdomain ?? ''}
                        onChange={(e) => update(i, { subdomain: e.target.value })}
                        placeholder="subdomain"
                        aria-label={`Rule ${i + 1} subdomain`}
                      />
                    </label>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        onChange={(e) => update(i, { enabled: e.target.checked })}
                        aria-label={`Rule ${i + 1} enabled`}
                      />
                      Enabled
                    </label>
                    <Badge variant="outline">
                      {edited ? 'Unsaved' : !r.enabled ? 'Disabled' : statusFor(current?.status)}
                    </Badge>
                    {!edited && r.enabled && current?.lastError && (
                      <span className="text-destructive">{current.lastError}</span>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    type="button"
                    onClick={() => remove(i)}
                    aria-label={`Remove rule ${i + 1}`}
                    className="hover:bg-destructive/10 focus-visible:ring-destructive/40 active:translate-y-px"
                  >
                    Remove
                  </Button>
                </div>
              </MotionCard>
            );
          })}
        </fieldset>
      </CardContent>
    </Card>
  );
}
