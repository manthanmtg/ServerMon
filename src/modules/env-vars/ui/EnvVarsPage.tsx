'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, KeyRound, LoaderCircle, Plus, RefreshCw, ShieldAlert } from 'lucide-react';
import ProShell from '@/components/layout/ProShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/components/ui/toast';
import { isAbortError } from '@/lib/fetch-utils';
import { cn } from '@/lib/utils';
import type { EnvVarRecord, EnvVarsSnapshot } from '../types';
import { fetchEnvVarsSnapshot, mutateEnvVar } from './envVarsApi';
import { EnvVarsAddModal, type ScopeChoice } from './EnvVarsAddModal';
import { EnvVarsTable } from './EnvVarsTable';

type ActiveView = 'persistent' | 'session' | 'system';

const VIEW_LABELS: Record<ActiveView, string> = {
  session: 'Env command',
  persistent: 'Saved',
  system: 'System',
};

export default function EnvVarsPage() {
  const { toast } = useToast();
  const [snapshot, setSnapshot] = useState<EnvVarsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>('session');
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
  const [showAdd, setShowAdd] = useState(false);
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [scope, setScope] = useState<ScopeChoice>('user');
  const [saving, setSaving] = useState(false);
  const mountedRef = useRef(true);
  const hasSnapshotRef = useRef(false);
  const loadControllerRef = useRef<AbortController | null>(null);
  const deletingKeyRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;

    if (hasSnapshotRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const data = await fetchEnvVarsSnapshot(controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      hasSnapshotRef.current = true;
      setSnapshot(data);
      setLoadError(null);
    } catch (error: unknown) {
      if (isAbortError(error) || controller.signal.aborted || !mountedRef.current) return;
      const message =
        error instanceof Error ? error.message : 'Failed to load environment variables';
      setLoadError(message);
      toast({ title: 'EnvVars unavailable', description: message, variant: 'destructive' });
    } finally {
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null;
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }
  }, [toast]);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      loadControllerRef.current?.abort();
    };
  }, [load]);

  const persistentRows = useMemo(() => snapshot?.persistent ?? [], [snapshot]);
  const sessionRows = useMemo(() => snapshot?.session ?? [], [snapshot]);
  const secretCount = useMemo(
    () => persistentRows.filter((record) => record.sensitive).length,
    [persistentRows]
  );

  const toggleReveal = (recordKey: string) => {
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(recordKey)) next.delete(recordKey);
      else next.add(recordKey);
      return next;
    });
  };

  const resetForm = () => {
    setKey('');
    setValue('');
    setScope('user');
    setShowAdd(false);
  };

  const saveVariable = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const data = await mutateEnvVar('POST', { key, value, scope });
      toast({
        title: data.applied ? 'Variable saved' : 'Admin command generated',
        description: data.message,
        variant: 'success',
      });
      resetForm();
      await load();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to save variable';
      toast({ title: 'Save failed', description: message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const deleteVariable = async (record: EnvVarRecord) => {
    if (deletingKeyRef.current === record.key) return;
    if (!window.confirm(`Delete ${record.key}?`)) return;
    deletingKeyRef.current = record.key;
    try {
      const data = await mutateEnvVar('DELETE', { key: record.key, scope: 'user' });
      toast({ title: 'Variable deleted', description: data.message, variant: 'success' });
      await load();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to delete variable';
      toast({ title: 'Delete failed', description: message, variant: 'destructive' });
    } finally {
      if (deletingKeyRef.current === record.key) {
        deletingKeyRef.current = null;
      }
    }
  };

  return (
    <ProShell title="EnvVars" subtitle="Host Environment Variables">
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card className="border-border/60">
            <CardContent className="pt-4 pb-4">
              <p className="text-2xl font-bold">{sessionRows.length}</p>
              <p className="text-xs text-muted-foreground">Env command</p>
            </CardContent>
          </Card>
          <Card className="border-border/60">
            <CardContent className="pt-4 pb-4">
              <p className="text-2xl font-bold">{persistentRows.length}</p>
              <p className="text-xs text-muted-foreground">Saved</p>
            </CardContent>
          </Card>
          <Card className="border-border/60">
            <CardContent className="pt-4 pb-4">
              <p className="text-2xl font-bold">{secretCount}</p>
              <p className="text-xs text-muted-foreground">Masked</p>
            </CardContent>
          </Card>
          <Card className="border-border/60">
            <CardContent className="pt-4 pb-4">
              <p className="text-sm font-mono truncate">
                {snapshot?.target.userFile ?? snapshot?.target.note ?? 'Detecting'}
              </p>
              <p className="text-xs text-muted-foreground">User Target</p>
            </CardContent>
          </Card>
        </div>

        <Card className="border-border/60">
          <CardHeader>
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
                Environment
              </CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label="Environment views" className="flex flex-wrap gap-2">
                  {(['session', 'persistent', 'system'] as const).map((view) => (
                    <Button
                      key={view}
                      type="button"
                      variant={activeView === view ? 'default' : 'outline'}
                      aria-pressed={activeView === view}
                      onClick={() => setActiveView(view)}
                    >
                      {VIEW_LABELS[view]}
                    </Button>
                  ))}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void load()}
                  disabled={loading || refreshing}
                  aria-label="Refresh"
                >
                  <RefreshCw
                    className={cn('h-4 w-4', refreshing && 'animate-spin')}
                    aria-hidden="true"
                  />
                </Button>
                <Button type="button" onClick={() => setShowAdd(true)} aria-label="Add variable">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add variable
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading && !snapshot ? (
              <div
                role="status"
                aria-label="Loading environment variables"
                className="flex items-center justify-center py-20"
              >
                <LoaderCircle className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
              </div>
            ) : loadError && !snapshot ? (
              <div
                role="alert"
                className="flex flex-col items-center justify-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-10 text-center"
              >
                <AlertTriangle className="h-6 w-6 text-destructive" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-destructive">
                    Failed to load environment variables
                  </p>
                  <p className="text-xs text-muted-foreground">{loadError}</p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </Button>
              </div>
            ) : (
              <>
                {loadError && snapshot && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        Refresh failed: {loadError}. Showing last known environment variables.
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void load()}
                      disabled={refreshing}
                    >
                      <RefreshCw
                        className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')}
                        aria-hidden="true"
                      />
                      Retry
                    </Button>
                  </div>
                )}
                {activeView === 'persistent' && (
                  <EnvVarsTable
                    rows={persistentRows}
                    canDelete={true}
                    revealed={revealed}
                    onToggleReveal={toggleReveal}
                    onDelete={deleteVariable}
                  />
                )}
                {activeView === 'session' && (
                  <EnvVarsTable
                    rows={sessionRows}
                    canDelete={false}
                    revealed={revealed}
                    onToggleReveal={toggleReveal}
                  />
                )}
                {activeView === 'system' && snapshot && (
                  <div className="grid gap-4 md:grid-cols-2">
                    {[
                      snapshot.systemInstructions.addTemplate,
                      snapshot.systemInstructions.deleteTemplate,
                    ].map((instruction) => (
                      <div
                        key={instruction.title}
                        className="rounded-lg border border-border/60 bg-muted/20 p-4 space-y-3"
                      >
                        <div className="flex items-center gap-2 font-semibold">
                          <ShieldAlert className="h-4 w-4 text-warning" aria-hidden="true" />
                          {instruction.title}
                        </div>
                        <pre className="overflow-x-auto rounded-md bg-background p-3 text-xs">
                          {instruction.command}
                        </pre>
                        <p className="text-xs text-muted-foreground">{instruction.description}</p>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {showAdd && (
          <EnvVarsAddModal
            keyName={key}
            onKeyNameChange={setKey}
            value={value}
            onValueChange={setValue}
            scope={scope}
            onScopeChange={setScope}
            saving={saving}
            onSave={saveVariable}
            onCancel={resetForm}
          />
        )}
      </div>
    </ProShell>
  );
}
