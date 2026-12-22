'use client';
import { proxyConfig, proxyConfigKey } from '@/lib/fleet/proxyConfig';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Badge } from '@/components/ui/badge';
import { ProxyRuleRow, type ProxyRule } from './ProxyRuleRow';
import { ProxySuggestionsPanel, type ServerMonBridgeRouteCandidate } from './ProxySuggestionsPanel';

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
          <ProxySuggestionsPanel suggestions={proxySuggestions} onAddSuggestion={addSuggestion} />
          {rules.map((r, i) => {
            const current = persisted.find((rule) => rule.name === r.name);
            const edited = !current || proxyConfigKey([r]) !== proxyConfigKey([current]);
            const statusLabel = edited
              ? 'Unsaved'
              : !r.enabled
                ? 'Disabled'
                : statusFor(current?.status);
            return (
              <ProxyRuleRow
                key={i}
                index={i}
                rule={r}
                statusLabel={statusLabel}
                lastError={!edited && r.enabled ? current?.lastError : undefined}
                onUpdate={update}
                onRemove={remove}
              />
            );
          })}
        </fieldset>
      </CardContent>
    </Card>
  );
}
