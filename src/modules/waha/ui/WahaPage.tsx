'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { ToastProvider, useToast } from '@/components/ui/toast';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { WahaInstanceDTO } from '@/modules/waha/types';
import InstanceTable from './components/InstanceTable';
import InstanceFormDialog, { InstanceFormValues } from './components/InstanceFormDialog';
import CreateInstanceWizard from './components/CreateInstanceWizard';
import SessionsPanel from './components/SessionsPanel';

const REQUEST_TIMEOUT_MS = 8_000;

function WahaPageInner() {
  const { toast } = useToast();
  const [instances, setInstances] = useState<WahaInstanceDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<WahaInstanceDTO | null>(null);
  const [pendingConnectName, setPendingConnectName] = useState('');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [selected, setSelected] = useState<WahaInstanceDTO | null>(null);
  const [deleting, setDeleting] = useState<WahaInstanceDTO | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const loadInstances = useCallback(async () => {
    const response = await resilientFetch('/api/modules/waha/instances', {
      cache: 'no-store',
      timeout: REQUEST_TIMEOUT_MS,
      retries: 1,
      retryDelay: 300,
      retryOnStatuses: [502, 503, 504],
    });
    const data = await safeJson<{ instances?: WahaInstanceDTO[]; error?: string }>(response);
    if (!response.ok) throw new Error(data?.error || 'Failed to load WAHA instances');
    if (!data?.instances) throw new Error('WAHA API returned an invalid response');
    setInstances(data.instances);
  }, []);

  const refresh = useCallback(async () => {
    try {
      await loadInstances();
      setLoadError(null);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      setLoadError(message);
      toast({
        title: 'Failed to load WAHA instances',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [loadInstances, toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openDashboard = (instance: WahaInstanceDTO) => {
    window.open(
      `/api/modules/waha/instances/${encodeURIComponent(instance.id)}/dashboard`,
      '_blank',
      'noopener,noreferrer'
    );
  };

  const handleSave = async (values: InstanceFormValues, instance: WahaInstanceDTO | null) => {
    const payload = instance
      ? {
          name: values.name,
          baseUrl: values.baseUrl,
          // Nullable update schema: send null so cleared optional fields are
          // actually cleared instead of silently keeping the stored value.
          notes: values.notes || null,
          containerName: values.containerName || null,
          ...(values.apiKey ? { apiKey: values.apiKey } : {}),
        }
      : {
          mode: 'connect' as const,
          name: values.name,
          baseUrl: values.baseUrl,
          apiKey: values.apiKey,
          notes: values.notes || undefined,
          containerName: values.containerName || undefined,
        };
    const response = await resilientFetch(
      instance ? `/api/modules/waha/instances/${instance.id}` : '/api/modules/waha/instances',
      {
        method: instance ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        timeout: REQUEST_TIMEOUT_MS,
        retries: 0,
      }
    );
    const data = (await response.json().catch(() => null)) as {
      error?: string;
      instance?: WahaInstanceDTO;
    } | null;
    if (!response.ok) {
      toast({ title: 'Failed to save instance', description: data?.error, variant: 'destructive' });
      return;
    }
    toast({ title: instance ? 'Instance updated' : 'Instance connected', variant: 'success' });
    setFormOpen(false);
    setEditing(null);
    setPendingConnectName('');
    // Spec flow: URL + API key + Test Connection, then register. In create
    // (connect) mode there is no id to test before saving, so verify
    // immediately after registration instead.
    if (!instance && data?.instance) {
      await verifyNewInstance(data.instance.id);
    }
    await refresh();
  };

  const verifyNewInstance = async (id: string) => {
    try {
      const testResponse = await resilientFetch(`/api/modules/waha/instances/${id}/test`, {
        method: 'POST',
        timeout: REQUEST_TIMEOUT_MS,
        retries: 0,
      });
      const testData = (await testResponse.json().catch(() => null)) as {
        healthy?: boolean;
        error?: string;
      } | null;
      if (testResponse.ok && testData?.healthy) {
        toast({ title: 'Instance connected — healthy', variant: 'success' });
      } else {
        const error = testData?.error || `HTTP ${testResponse.status}`;
        toast({ title: `Connected but unreachable: ${error}`, variant: 'warning' });
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      toast({ title: `Connected but unreachable: ${message}`, variant: 'warning' });
    }
  };

  const handleDeploy = async (instance: WahaInstanceDTO) => {
    try {
      const response = await resilientFetch(`/api/modules/waha/instances/${instance.id}/deploy`, {
        method: 'POST',
        timeout: REQUEST_TIMEOUT_MS,
        retries: 0,
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || `HTTP ${response.status}`);
      }
      toast({ title: 'Deploy queued', variant: 'default' });
      await refresh();
    } catch (error: unknown) {
      toast({
        title: 'Failed to queue deploy',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    }
  };

  const handleToggleEnabled = async (instance: WahaInstanceDTO) => {
    const response = await resilientFetch(`/api/modules/waha/instances/${instance.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !instance.enabled }),
      timeout: REQUEST_TIMEOUT_MS,
      retries: 0,
    });
    const data = (await response.json().catch(() => null)) as { error?: string } | null;
    if (!response.ok) {
      toast({
        title: 'Failed to update instance',
        description: data?.error,
        variant: 'destructive',
      });
      return;
    }
    await refresh();
  };

  const confirmDelete = async () => {
    if (!deleting || deletingBusy) return;
    setDeletingBusy(true);
    try {
      const response = await resilientFetch(`/api/modules/waha/instances/${deleting.id}`, {
        method: 'DELETE',
        timeout: REQUEST_TIMEOUT_MS,
        retries: 0,
      });
      const data = (await response.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!response.ok) throw new Error(data?.error || 'Failed to delete instance');
      toast({ title: data?.message || 'Instance removed', variant: 'success' });
      if (selected?.id === deleting.id) setSelected(null);
      setDeleting(null);
      await refresh();
    } catch (error: unknown) {
      toast({
        title: 'Failed to delete instance',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">WAHA Instances</h1>
          <p className="text-sm text-muted-foreground">
            Manage WhatsApp HTTP API instances, sessions, and dashboards.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            Connect existing
          </Button>
          <Button variant="outline" onClick={() => setWizardOpen(true)}>
            Deploy new container
          </Button>
        </div>
      </div>

      <InstanceTable
        instances={instances}
        loading={loading}
        error={loadError}
        onRetry={() => {
          void refresh();
        }}
        onSessions={(instance) =>
          setSelected((prev) => (prev?.id === instance.id ? null : instance))
        }
        onEdit={(instance) => {
          setEditing(instance);
          setFormOpen(true);
        }}
        onDelete={setDeleting}
        onToggleEnabled={handleToggleEnabled}
        onOpenDashboard={openDashboard}
        onDeploy={(instance) => {
          void handleDeploy(instance);
        }}
        onCreate={() => {
          setEditing(null);
          setFormOpen(true);
        }}
        onDeployWizard={() => setWizardOpen(true)}
      />

      {selected && <SessionsPanel instance={selected} onClose={() => setSelected(null)} />}

      <InstanceFormDialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setPendingConnectName('');
        }}
        onSave={handleSave}
        instance={editing}
        initialName={editing ? undefined : pendingConnectName}
      />

      <CreateInstanceWizard
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        onCompleted={() => {
          void refresh();
        }}
        onRequestConnect={(name) => {
          setEditing(null);
          setPendingConnectName(name);
          setFormOpen(true);
        }}
      />

      <ConfirmationModal
        isOpen={deleting !== null}
        title={`Delete ${deleting?.name ?? 'instance'}?`}
        message={
          deleting?.deployment?.managed
            ? 'This is a ServerMon-managed deployment. Deleting removes the Docker container AND its persistent session data.'
            : 'This removes the instance from ServerMon. The WAHA server itself is untouched.'
        }
        confirmLabel="Delete"
        variant="danger"
        isLoading={deletingBusy}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          void confirmDelete();
        }}
      />
    </div>
  );
}

export default function WahaPage() {
  return (
    <ToastProvider>
      <WahaPageInner />
    </ToastProvider>
  );
}
