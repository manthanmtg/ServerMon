'use client';
import { useEffect, useState, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { formatBytes } from '@/lib/utils';

interface BackupJob {
  _id: string;
  type: string;
  scopes: string[];
  destination: { kind: string; path?: string };
  status: string;
  sizeBytes?: number;
  manifestPath?: string;
  retentionDays?: number;
  createdAt?: string;
  finishedAt?: string;
  error?: string;
}

const SCOPES = [
  'nodes',
  'publicRoutes',
  'configs',
  'nginx',
  'certs',
  'policies',
  'audit',
  'retention',
  'templates',
  'imported',
] as const;

function statusVariant(status: string): BadgeVariant {
  switch (status) {
    case 'completed':
      return 'success';
    case 'failed':
      return 'destructive';
    case 'running':
    case 'queued':
      return 'default';
    default:
      return 'outline';
  }
}

export function BackupRestorePanel() {
  const [jobs, setJobs] = useState<BackupJob[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [selectedScopes, setSelectedScopes] = useState<Record<string, boolean>>({
    nodes: true,
    publicRoutes: true,
    configs: true,
  });
  const [retentionDays, setRetentionDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [restoreId, setRestoreId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/fleet/backups');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setJobs(data.jobs ?? []);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const runBackup = async () => {
    setBusy(true);
    setError(null);
    try {
      const scopes = Object.entries(selectedScopes)
        .filter(([, v]) => v)
        .map(([k]) => k);
      if (scopes.length === 0) {
        throw new Error('Pick at least one scope');
      }
      const res = await fetch('/api/fleet/backups', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'manual',
          scopes,
          destination: { kind: 'local' },
          retentionDays,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setShowForm(false);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const confirmRestore = async () => {
    if (!restoreId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/fleet/backups/${restoreId}/restore`, { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setRestoreId(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle>Backups</CardTitle>
          <Button onClick={() => setShowForm((v) => !v)} className="shrink-0 max-md:min-h-[44px]">
            {showForm ? 'Close' : 'Run backup now'}
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {error && (
            <div
              role="alert"
              className="rounded border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive"
            >
              {error}
            </div>
          )}
          {showForm && (
            <div className="space-y-3 rounded border border-border p-3">
              <div>
                <div className="text-sm font-medium mb-2">Scopes</div>
                <div className="flex flex-wrap gap-3">
                  {SCOPES.map((s) => (
                    <label
                      key={s}
                      className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-within:ring-2 focus-within:ring-ring"
                    >
                      <input
                        type="checkbox"
                        checked={!!selectedScopes[s]}
                        onChange={(e) =>
                          setSelectedScopes((prev) => ({
                            ...prev,
                            [s]: e.target.checked,
                          }))
                        }
                      />
                      {s}
                    </label>
                  ))}
                </div>
              </div>
              <Input
                label="Retention days"
                type="number"
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value))}
              />
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => setShowForm(false)}
                  type="button"
                  className="max-md:min-h-[44px]"
                >
                  Cancel
                </Button>
                <Button
                  onClick={runBackup}
                  disabled={busy}
                  loading={busy}
                  type="button"
                  className="max-md:min-h-[44px]"
                >
                  Run backup
                </Button>
              </div>
            </div>
          )}
          {!jobs && (
            <div className="flex justify-center py-6">
              <Spinner />
            </div>
          )}
          {jobs && jobs.length === 0 && (
            <p className="text-sm text-muted-foreground">No backup jobs yet.</p>
          )}
          {jobs && jobs.length > 0 && (
            <div className="md:overflow-x-auto">
              <table aria-label="Backup jobs" className="w-full text-sm max-md:block">
                <thead className="max-md:sr-only">
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th scope="col" className="py-2 pr-2 font-medium">
                      Status
                    </th>
                    <th scope="col" className="py-2 pr-2 font-medium">
                      Scopes
                    </th>
                    <th scope="col" className="py-2 pr-2 font-medium">
                      Size
                    </th>
                    <th scope="col" className="py-2 pr-2 font-medium">
                      Manifest
                    </th>
                    <th scope="col" className="py-2 pr-2 font-medium">
                      Created
                    </th>
                    <th scope="col" className="py-2 pr-2 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="max-md:block max-md:divide-y max-md:divide-border/50">
                  {jobs.map((j) => (
                    <tr
                      key={j._id}
                      className="border-b border-border/50 last:border-none max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-2 max-md:border-b-0 max-md:py-3 max-md:first:pt-0 max-md:last:pb-0 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                    >
                      <td className="py-2 pr-2 max-md:col-start-1 max-md:row-start-1">
                        <Badge variant={statusVariant(j.status)}>{j.status}</Badge>
                      </td>
                      <td className="py-2 pr-2 text-xs max-md:col-span-full max-md:row-start-2 max-md:break-words">
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          Scopes
                        </span>
                        {j.scopes.join(', ')}
                      </td>
                      <td className="py-2 pr-2 text-xs font-mono tabular-nums max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end max-md:text-right">
                        {j.sizeBytes ? formatBytes(j.sizeBytes) : '—'}
                      </td>
                      <td
                        className="py-2 pr-2 text-xs font-mono md:max-w-[20ch] md:truncate max-md:col-span-full max-md:row-start-3 max-md:break-all"
                        title={j.manifestPath}
                      >
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          Manifest
                        </span>
                        {j.manifestPath ?? '—'}
                      </td>
                      <td className="py-2 pr-2 text-xs text-muted-foreground max-md:col-span-full max-md:row-start-4">
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          Created
                        </span>
                        {j.createdAt ? new Date(j.createdAt).toLocaleString() : '—'}
                      </td>
                      <td className="py-2 pr-2 text-right max-md:col-span-full max-md:row-start-5 max-md:flex max-md:justify-end">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={j.status !== 'completed' || !j.manifestPath}
                          onClick={() => setRestoreId(j._id)}
                          className="max-md:min-h-[44px]"
                        >
                          Restore
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <ConfirmationModal
        isOpen={restoreId !== null}
        onCancel={() => setRestoreId(null)}
        onConfirm={confirmRestore}
        title="Restore from backup?"
        message="Restoring will re-insert documents from this backup. Existing documents with matching IDs may conflict."
        confirmLabel="Restore"
        variant="warning"
        isLoading={busy}
      />
    </div>
  );
}
