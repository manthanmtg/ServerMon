'use client';

import { type FormEvent, useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Database, LoaderCircle, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { resilientFetch } from '@/lib/fetch-utils';
import { DatabaseDeploymentCard, type DatabaseAction } from './DatabaseDeploymentCard';
import { DatabaseSummaryCards, deriveDatabaseSummary } from './DatabaseSummaryCards';
import {
  databaseFormToPayload,
  databaseTemplateMap,
  initialDatabaseForm,
  NewDatabaseFormModal,
  type DatabaseFormState,
} from './NewDatabaseFormModal';
import type { DatabaseTemplateId, ManagedDatabaseDTO } from '../types';

type Target = { id: string; name: string };
type Listener = { id: string; nodeId: string; host: string; port: number; status: string };
export default function DatabasesPage({ initialTarget = 'hub' }: { initialTarget?: string } = {}) {
  const [target, setTarget] = useState(initialTarget);
  const [defaultDataRoot, setDefaultDataRoot] = useState<string>();
  const [targets, setTargets] = useState<Target[]>([]);
  const [listeners, setListeners] = useState<Listener[]>([]);
  const [canTransfer, setCanTransfer] = useState(false);
  const [gateway, setGateway] = useState(false);
  const query = '?nodeId=' + target;
  const [databases, setDatabases] = useState<ManagedDatabaseDTO[]>([]);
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

  const requestId = useRef(0);
  const load = useCallback(async () => {
    const seq = ++requestId.current;
    try {
      const response = await fetch('/api/modules/databases' + query, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to load databases');
      if (seq !== requestId.current) return;
      setDatabases(data.databases || []);
      setTargets(data.targets ?? []);
      setDefaultDataRoot(data.defaultDataRoot);
      setListeners(data.endpoints ?? []);
      setCanTransfer(!!data.canTransfer);
      setGateway(!!data.gateway);
    } catch (err: unknown) {
      if (seq === requestId.current)
        setError(err instanceof Error ? err.message : 'Failed to load databases');
    } finally {
      if (seq === requestId.current) setLoading(false);
    }
  }, [query]);
  const pending = databases.some(
    (d) => d.operation?.state === 'queued' || d.operation?.state === 'running'
  );
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), pending ? 2500 : 30000);
    return () => {
      clearInterval(timer);
    };
  }, [load, pending]);

  const summary = useMemo(() => deriveDatabaseSummary(databases), [databases]);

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

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch('/api/modules/databases' + query, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(databaseFormToPayload(form)),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to create database');
      setForm(initialDatabaseForm);
      setRevealedPassword(false);
      setFormOpen(false);
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create database');
    } finally {
      setSubmitting(false);
    }
  };

  const operate = useCallback(
    async (id: string, body: Record<string, unknown>, node = target) => {
      setWorkingId(id);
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
              revision: databases.find((d) => d.id === id)?.revision,
            }),
            timeout: 25000,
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
    [databases, load, target]
  );
  const deploy = (db: ManagedDatabaseDTO) => {
    setExpandedDatabaseIds((ids) => new Set(ids).add(db.id));
    setOperationLogs({ [db.id]: ['Deploy request sent to ServerMon.'] });
    return operate(db.id, { action: 'deploy' });
  };
  const action = (db: ManagedDatabaseDTO, action: DatabaseAction) => operate(db.id, { action });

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
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setDefaultDataRoot(undefined);
              setLoading(true);
              setDatabases([]);
              setError(null);
              setExpandedDatabaseIds(new Set());
            }}
          >
            <option value="hub">This machine</option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
            {target !== 'hub' && !targets.some((t) => t.id === target) && (
              <option value={target}>Offline</option>
            )}
          </select>
        </label>
        <Button
          onClick={() => {
            setError(null);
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

      <DatabaseSummaryCards summary={summary} />
      {listeners
        .filter((l) => l.nodeId !== target || !databases.some((d) => d.id === l.id))
        .map((l) => (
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
              key={database.id}
              database={database}
              target={target}
              gateway={gateway}
              canTransfer={canTransfer}
              onOperate={operate}
              isWorking={
                workingId === database.id ||
                database.operation?.state === 'queued' ||
                database.operation?.state === 'running'
              }
              isExpanded={expandedDatabaseIds.has(database.id)}
              copiedConnectionId={copiedConnectionId}
              operationLogs={operationLogs[database.id] ?? []}
              onDeploy={deploy}
              onAction={action}
              onCopyConnection={copyText}
              onToggleExpanded={toggleDatabaseExpanded}
            />
          ))
        )}
      </div>

      {formOpen && (
        <NewDatabaseFormModal
          hostLabel={
            target === 'hub'
              ? 'This machine'
              : (targets.find((t) => t.id === target)?.name ?? target)
          }
          defaultDataRoot={defaultDataRoot}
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
