'use client';

import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Database, LoaderCircle, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { resilientFetch } from '@/lib/fetch-utils';
import { loadInventory, type Deployment, type Target } from './inventory';
import { DatabaseDeploymentCard } from './DatabaseDeploymentCard';
import { DatabaseSummaryCards, deriveDatabaseSummary } from './DatabaseSummaryCards';
import {
  databaseFormToPayload,
  databaseTemplateMap,
  initialDatabaseForm,
  NewDatabaseFormModal,
  type DatabaseFormState,
} from './NewDatabaseFormModal';
import type { DatabaseTemplateId } from '../types';

const keyOf = (db: Deployment) => db.nodeId + ':' + db.id;
type Listener = { id: string; nodeId: string; host: string; port: number; status: string };
export default function DatabasesPage({ initialTarget = 'all' }: { initialTarget?: string } = {}) {
  const [target, setTarget] = useState(initialTarget);
  const [defaultDataRoot, setDefaultDataRoot] = useState<string>();
  const [localMachine, setLocalMachine] = useState('This machine');
  const [targets, setTargets] = useState<Target[]>([]);
  const [listeners, setListeners] = useState<Listener[]>([]);
  const [canTransfer, setCanTransfer] = useState(false);
  const [gateway, setGateway] = useState(false);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const all = target === 'all' && (targets.length > 0 || unavailable.length > 0);
  const [createHost, setCreateHost] = useState('hub');
  const hostName = (id: string) =>
    id === 'hub' ? localMachine : (targets.find((t) => t.id === id)?.name ?? id);
  const [databases, setDatabases] = useState<Deployment[]>([]);
  const [form, setForm] = useState<DatabaseFormState>(initialDatabaseForm);
  const [formOpen, setFormOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [operationLogs, setOperationLogs] = useState<Record<string, string[]>>({});
  const [expandedDatabaseIds, setExpandedDatabaseIds] = useState<Set<string>>(() => new Set());
  const [copiedConnectionId, setCopiedConnectionId] = useState<string | null>(null);
  const [revealedPassword, setRevealedPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentRequest = useRef<AbortController | null>(null);
  const [loadError, setLoadError] = useState('');
  const load = useCallback(async () => {
    currentRequest.current?.abort();
    const controller = new AbortController();
    currentRequest.current = controller;
    try {
      const data = await loadInventory(target, controller.signal);
      if (controller.signal.aborted) return;
      setLoadError('');
      setUnavailable(data.unavailable);
      setDatabases(data.databases);
      setTargets(data.targets);
      setLocalMachine(data.localMachine ? data.localMachine + ' (this machine)' : 'This machine');
      setDefaultDataRoot(data.defaultDataRoot);
      setListeners(data.endpoints ?? []);
      setCanTransfer(!!data.canTransfer);
      setGateway(!!data.gateway);
    } catch (err: unknown) {
      if (!controller.signal.aborted)
        setLoadError(err instanceof Error ? err.message : 'Failed to load databases');
    } finally {
      if (!controller.signal.aborted) {
        currentRequest.current = null;
        setLoading(false);
      }
    }
  }, [target]);
  const pending = databases.some(
    (d) =>
      (d.setup && d.setup.stage !== 'failed') ||
      d.operation?.state === 'queued' ||
      d.operation?.state === 'running'
  );
  useEffect(() => {
    void load();
    const timer = setInterval(
      () => {
        if (!currentRequest.current) void load();
      },
      pending ? 2500 : 30000
    );
    return () => {
      currentRequest.current?.abort();
      clearInterval(timer);
    };
  }, [load, pending]);

  const summary = useMemo(() => deriveDatabaseSummary(databases), [databases]);
  const standaloneListeners = useMemo(() => {
    const idsByNode = new Map<string | null, Set<string>>();
    for (const database of databases) {
      const ids = idsByNode.get(database.nodeId) ?? new Set<string>();
      ids.add(database.id);
      idsByNode.set(database.nodeId, ids);
    }
    return listeners.filter((listener) => !idsByNode.get(listener.nodeId)?.has(listener.id));
  }, [listeners, databases]);

  const updateForm = <K extends keyof DatabaseFormState>(key: K, value: DatabaseFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const updateTemplate = (templateId: DatabaseTemplateId) => {
    const template = databaseTemplateMap[templateId];
    setForm((current) => ({
      ...current,
      templateId,
      version: template.defaultVersion,
      port: template.defaultPort,
      username: template.defaultUsername,
      databaseName: template.defaultDatabaseName,
    }));
  };

  const copyText = useCallback(async (value: string, databaseId?: string) => {
    await navigator.clipboard?.writeText(value);
    if (databaseId) {
      setCopiedConnectionId(databaseId);
      window.setTimeout(() => {
        setCopiedConnectionId((current) => (current === databaseId ? null : current));
      }, 2000);
    }
  }, []);

  const toggleDatabaseExpanded = useCallback((databaseId: string) => {
    setExpandedDatabaseIds((current) => {
      const next = new Set(current);
      if (next.has(databaseId)) {
        next.delete(databaseId);
      } else {
        next.add(databaseId);
      }
      return next;
    });
  }, []);

  function switchTarget(next: string) {
    currentRequest.current?.abort();
    setTarget(next);
    setLoadError('');
    setUnavailable([]);
    setDefaultDataRoot(undefined);
    setLoading(true);
    setDatabases([]);
    setError(null);
    setExpandedDatabaseIds(new Set());
  }

  const submit = async (endpoint?: Record<string, unknown>) => {
    if (createHost !== 'hub' && !targets.some((t) => t.id === createHost)) {
      setError('The selected host is offline. Choose another host or wait for it to reconnect.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch('/api/modules/databases?nodeId=' + createHost, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...databaseFormToPayload(form), endpoint }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to create database');
      setForm(initialDatabaseForm);
      setRevealedPassword(false);
      setFormOpen(false);
      if (target !== 'all' && target !== createHost) switchTarget(createHost);
      else await load();
      if (data.warning) setError(data.warning);
      if (endpoint && data.database?.id)
        setExpandedDatabaseIds((prev) => new Set(prev).add(createHost + ':' + data.database.id));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create database');
    } finally {
      setSubmitting(false);
    }
  };

  const operate = useCallback(
    async (id: string, body: Record<string, unknown>, node: string) => {
      setWorkingId(node + ':' + id);
      setError(null);
      try {
        const response = await resilientFetch(
          '/api/modules/databases/' + id + '/action?nodeId=' + node,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(typeof crypto.randomUUID === 'function'
                ? { 'Idempotency-Key': crypto.randomUUID() }
                : {}),
            },
            body: JSON.stringify({
              ...body,
              revision: databases.find((d) => d.id === id && d.nodeId === node)?.revision,
            }),
            timeout: body.action === 'publish' || body.action === 'open-firewall' ? 150000 : 25000,
          }
        );
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Request failed');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Request failed');
      } finally {
        setWorkingId(null);
        setOperationLogs({});
        await load();
      }
    },
    [databases, load]
  );
  const deploy = (db: Deployment) => {
    setExpandedDatabaseIds((ids) => new Set(ids).add(keyOf(db)));
    setOperationLogs({ [keyOf(db)]: ['Deploy request sent to ServerMon.'] });
    return operate(db.id, { action: 'deploy' }, db.nodeId);
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-normal">Database Deployments</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Manage private databases, backups and hub TCP endpoints.
          </p>
        </div>
        <label className="flex items-center gap-3 text-sm lg:ml-auto">
          Deployment host
          <select
            className="h-11 max-w-60 rounded-lg border border-border bg-background px-3"
            disabled={!!workingId}
            value={target === 'all' && !all ? 'hub' : target}
            onChange={(e) => switchTarget(e.target.value)}
          >
            {(targets.length > 0 || unavailable.length > 0) && (
              <option value="all">All machines</option>
            )}
            <option value="hub">This machine</option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
            {target !== 'all' && target !== 'hub' && !targets.some((t) => t.id === target) && (
              <option value={target}>Offline</option>
            )}
          </select>
        </label>
        <Button
          onClick={() => {
            setError(null);
            setCreateHost(target === 'all' ? 'hub' : target);
            setFormOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          New Database
        </Button>
      </div>

      {error && !formOpen && (
        <div className="rounded-lg border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      )}
      {!!unavailable.length && (
        <p role="status" className="text-sm text-warning">
          Partial inventory. Could not load {unavailable.join(', ')}.
        </p>
      )}
      {all && (
        <p className="text-sm text-muted-foreground">
          Showing this machine and connected Fleet hosts.
        </p>
      )}
      <DatabaseSummaryCards
        summary={summary}
        unknownRoutes={databases.some((d) => d.managedBy?.available === false)}
      />
      {standaloneListeners.map((l) => (
        <div
          className="flex flex-wrap items-center justify-between rounded-lg border border-border p-3 text-sm"
          key={l.nodeId + l.id}
        >
          Hub listener · {l.host}:{l.port} · {l.status}
          <Button variant="outline" onClick={() => operate(l.id, { action: 'revoke' }, l.nodeId)}>
            Disable endpoint
          </Button>
        </div>
      ))}

      <div className="space-y-3">
        {loading ? (
          <Card>
            <CardContent className="flex items-center justify-center py-12 text-sm text-muted-foreground">
              <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
              Loading databases
            </CardContent>
          </Card>
        ) : !databases.length && (loadError || unavailable.length) ? (
          <Button variant="outline" onClick={() => void load()}>
            Retry inventory
          </Button>
        ) : databases.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-14 text-center">
              <Database className="h-10 w-10 text-muted-foreground" />
              <h3 className="mt-4 text-base font-semibold">No databases yet</h3>
              <p className="mt-2 max-w-md text-sm text-muted-foreground">
                Create a Docker-backed MongoDB, PostgreSQL, or MySQL instance with persistent data
                on the selected host.
              </p>
            </CardContent>
          </Card>
        ) : (
          databases.map((database) => (
            <DatabaseDeploymentCard
              key={keyOf(database)}
              database={database}
              target={database.nodeId}
              hostLabel={all || database.nodeId !== 'hub' ? hostName(database.nodeId) : undefined}
              gateway={gateway}
              canTransfer={canTransfer && database.nodeId === 'hub'}
              onOperate={(id, body) => operate(id, body, database.nodeId)}
              isWorking={
                workingId === keyOf(database) ||
                database.operation?.state === 'queued' ||
                database.operation?.state === 'running'
              }
              isExpanded={expandedDatabaseIds.has(keyOf(database))}
              copiedConnectionId={copiedConnectionId === keyOf(database) ? database.id : null}
              operationLogs={operationLogs[keyOf(database)] ?? []}
              onDeploy={() => deploy(database)}
              onAction={(_, action) => operate(database.id, { action }, database.nodeId)}
              onCopyConnection={(value) => copyText(value, keyOf(database))}
              onToggleExpanded={() => toggleDatabaseExpanded(keyOf(database))}
            />
          ))
        )}
      </div>

      {formOpen && (
        <NewDatabaseFormModal
          gateway={gateway}
          hostLabel={hostName(createHost)}
          hosts={[{ id: 'hub', name: localMachine }, ...targets]}
          hostId={createHost}
          onHostChange={(id) => {
            setCreateHost(id);
            setError(null);
          }}
          defaultDataRoot={
            createHost === (target === 'all' ? 'hub' : target)
              ? defaultDataRoot
              : targets.find((t) => t.id === createHost)?.defaultDataRoot
          }
          error={error}
          form={form}
          submitting={submitting}
          revealedPassword={revealedPassword}
          onClose={() => {
            setError(null);
            setFormOpen(false);
            setRevealedPassword(false);
            setForm(initialDatabaseForm);
          }}
          onSubmit={submit}
          onUpdateForm={updateForm}
          onUpdateTemplate={updateTemplate}
          onTogglePassword={() => setRevealedPassword((value) => !value)}
        />
      )}
    </div>
  );
}
