'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Database } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { PageSkeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import dynamic from 'next/dynamic';

import type { DockerSnapshot } from '../types';
import { DockerHeader } from './components/DockerHeader';
import { DockerStats } from './components/DockerStats';
import { ContainerTable } from './components/ContainerTable';
import { AssetManager } from './components/AssetManager';
import { DockerSidebar } from './components/DockerSidebar';

const ResourceCharts = dynamic(
  () => import('./components/ResourceCharts').then((m) => m.ResourceCharts),
  { ssr: false }
);
const IOCharts = dynamic(() => import('./components/IOCharts').then((m) => m.IOCharts), {
  ssr: false,
});
const DockerTerminal = dynamic(
  () => import('./components/DockerTerminal').then((m) => m.DockerTerminal),
  { ssr: false }
);

const DOCKER_SNAPSHOT_TIMEOUT_MS = 8000;

type DockerAssetType = 'images' | 'volumes' | 'networks';

type DockerRemovalTarget =
  | {
      kind: 'container';
      id: string;
      name: string;
      resourceLabel: 'container';
    }
  | {
      kind: 'asset';
      id: string;
      name: string;
      resourceLabel: 'image' | 'volume' | 'network';
      assetType: DockerAssetType;
    };

export function selectDockerContainer(
  containers: DockerSnapshot['containers'],
  selectedContainerId: string | null
) {
  return (
    containers.find((container) => container.id === selectedContainerId) || containers[0] || null
  );
}

export default function DockerPage() {
  const { toast } = useToast();
  const [snapshot, setSnapshot] = useState<DockerSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshMs, setRefreshMs] = useState(5000);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedContainerId, setSelectedContainerId] = useState<string | null>(null);
  const [terminalCommand, setTerminalCommand] = useState('docker ps -a\n');
  const [sessionId] = useState(() => `docker-${crypto.randomUUID()}`);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [removalTarget, setRemovalTarget] = useState<DockerRemovalTarget | null>(null);
  const [removing, setRemoving] = useState(false);
  const snapshotRequestSequence = useRef(0);

  const loadSnapshot = useCallback(async () => {
    const requestSequence = ++snapshotRequestSequence.current;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      controller.abort();
    }, DOCKER_SNAPSHOT_TIMEOUT_MS);

    try {
      const response = await fetch('/api/modules/docker', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to fetch docker data');
      }
      if (requestSequence === snapshotRequestSequence.current) {
        setSnapshot(data);
        setSelectedContainerId((currentId) => currentId || data.containers[0]?.id || null);
      }
    } catch (error: unknown) {
      const isAbortError = error instanceof DOMException && error.name === 'AbortError';
      toast({
        title: 'Docker snapshot failed',
        description: isAbortError
          ? `Docker snapshot timed out after ${DOCKER_SNAPSHOT_TIMEOUT_MS / 1000}s`
          : error instanceof Error
            ? error.message
            : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      window.clearTimeout(timeoutId);
    }
  }, [toast]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadSnapshot().finally(() => {
      if (active) {
        setLoading(false);
      }
    });

    const interval = window.setInterval(() => {
      loadSnapshot().catch(() => {
        // Non-blocking retry loop for live dashboard updates.
      });
    }, refreshMs);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [loadSnapshot, refreshMs]);

  const topContainers = useMemo(
    () => [...(snapshot?.containers || [])].sort((a, b) => b.cpuPercent - a.cpuPercent).slice(0, 5),
    [snapshot]
  );

  const selectedContainer = useMemo(
    () => selectDockerContainer(snapshot?.containers ?? [], selectedContainerId),
    [selectedContainerId, snapshot?.containers]
  );

  const ioHistory = useMemo(() => {
    if (!snapshot || !selectedContainer) return [];
    return snapshot.history.map((entry) => {
      const point = entry.containers.find((container) => container.id === selectedContainer.id);
      return {
        timestamp: new Date(entry.timestamp).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        read: point?.blockReadBytes || 0,
        write: point?.blockWriteBytes || 0,
      };
    });
  }, [selectedContainer, snapshot]);

  const networkHistory = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.history.map((entry) => {
      const top = [...entry.containers]
        .sort(
          (a, b) => b.networkInBytes + b.networkOutBytes - (a.networkInBytes + a.networkOutBytes)
        )
        .slice(0, 4);
      const row: Record<string, number | string> & { timestamp: string } = {
        timestamp: new Date(entry.timestamp).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
      };
      top.forEach((container, index) => {
        row[`c${index}`] = container.networkInBytes + container.networkOutBytes;
        row[`n${index}`] = container.name;
      });
      return row;
    });
  }, [snapshot]);

  const runAction = useCallback(
    async (containerId: string, action: 'start' | 'stop' | 'restart' | 'remove') => {
      setPendingActionId(containerId);
      try {
        const response = await fetch(`/api/modules/docker/${containerId}/action`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || 'Failed to execute action');
        }
        setTerminalCommand(`docker ${action} ${data.container?.name || containerId}\n`);
        toast({ title: `${action} complete`, description: data.message, variant: 'success' });
        await loadSnapshot();
      } catch (error: unknown) {
        toast({
          title: `Docker ${action} failed`,
          description: error instanceof Error ? error.message : 'Unknown error',
          variant: 'destructive',
        });
      } finally {
        setPendingActionId(null);
      }
    },
    [loadSnapshot, toast]
  );

  const deleteAsset = useCallback(
    async (id: string, type: DockerAssetType) => {
      const url = `/api/modules/docker/${type}/${id}`;
      try {
        const response = await fetch(url, { method: 'DELETE' });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || `Failed to remove ${type.slice(0, -1)}`);
        }
        toast({ title: 'Removal complete', description: data.message, variant: 'success' });
        await loadSnapshot();
      } catch (error: unknown) {
        toast({
          title: 'Removal failed',
          description: error instanceof Error ? error.message : 'Unknown error',
          variant: 'destructive',
        });
      }
    },
    [loadSnapshot, toast]
  );

  const requestContainerRemoval = useCallback(
    (id: string) => {
      const container = snapshot?.containers.find((item) => item.id === id);
      if (!container) return;

      setRemovalTarget({
        kind: 'container',
        id: container.id,
        name: container.name,
        resourceLabel: 'container',
      });
    },
    [snapshot]
  );

  const requestAssetRemoval = useCallback(
    (id: string, assetType: DockerAssetType) => {
      if (assetType === 'images') {
        const image = snapshot?.images.find((item) => item.id === id);
        setRemovalTarget({
          kind: 'asset',
          id,
          name: image ? `${image.repository}:${image.tag}` : id,
          resourceLabel: 'image',
          assetType,
        });
        return;
      }

      if (assetType === 'volumes') {
        const volume = snapshot?.volumes.find((item) => item.name === id);
        setRemovalTarget({
          kind: 'asset',
          id,
          name: volume?.name ?? id,
          resourceLabel: 'volume',
          assetType,
        });
        return;
      }

      const network = snapshot?.networks.find((item) => item.id === id);
      setRemovalTarget({
        kind: 'asset',
        id,
        name: network?.name ?? id,
        resourceLabel: 'network',
        assetType,
      });
    },
    [snapshot]
  );

  const confirmRemoval = useCallback(async () => {
    if (!removalTarget || removing) return;

    setRemoving(true);
    try {
      if (removalTarget.kind === 'container') {
        await runAction(removalTarget.id, 'remove');
      } else {
        await deleteAsset(removalTarget.id, removalTarget.assetType);
      }
    } finally {
      setRemoving(false);
      setRemovalTarget(null);
    }
  }, [deleteAsset, removalTarget, removing, runAction]);

  const handleLogs = useCallback((id: string, name: string) => {
    setSelectedContainerId(id);
    setTerminalCommand(`docker logs -f ${name}\n`);
  }, []);

  const handleExec = useCallback((id: string, name: string) => {
    setSelectedContainerId(id);
    setTerminalCommand(`docker exec -it ${name} sh\n`);
  }, []);

  const handleContainerAction = useCallback(
    (id: string, action: 'start' | 'stop' | 'restart' | 'remove') => {
      if (action === 'remove') {
        requestContainerRemoval(id);
        return;
      }
      void runAction(id, action);
    },
    [requestContainerRemoval, runAction]
  );

  const handleRefreshNow = useCallback(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  if (loading) {
    return <PageSkeleton statCards={3} />;
  }

  return (
    <div className="space-y-6 pb-20" data-testid="docker-page">
      <DockerHeader
        snapshot={snapshot}
        refreshMs={refreshMs}
        onRefreshChange={setRefreshMs}
        onRefreshNow={handleRefreshNow}
      />

      <div className="flex flex-col gap-8 animate-in fade-in slide-in-from-bottom-4 duration-700">
        <DockerStats snapshot={snapshot} />

        <ResourceCharts snapshot={snapshot} topContainers={topContainers} />

        <IOCharts
          snapshot={snapshot}
          selectedContainer={selectedContainer}
          ioHistory={ioHistory}
          networkHistory={networkHistory}
          onContainerChange={setSelectedContainerId}
        />

        <ContainerTable
          snapshot={snapshot}
          expandedId={expandedId}
          pendingActionId={pendingActionId}
          onExpand={setExpandedId}
          onAction={handleContainerAction}
          onLogs={handleLogs}
          onExec={handleExec}
        />

        <AssetManager
          images={snapshot?.images || []}
          volumes={snapshot?.volumes || []}
          networks={snapshot?.networks || []}
          onDelete={requestAssetRemoval}
        />

        <DockerTerminal
          terminalCommand={terminalCommand}
          sessionId={sessionId}
          onCommandChange={setTerminalCommand}
        />

        <DockerSidebar snapshot={snapshot} />

        {!snapshot?.daemonReachable && (
          <Card className="border-destructive/40 bg-destructive/5 shadow-lg shadow-destructive/10 overflow-hidden relative">
            <div className="absolute inset-x-0 top-0 h-1 bg-destructive/20" />
            <CardContent className="p-6">
              <div className="flex items-start gap-4">
                <div className="p-2 rounded-full bg-destructive/10">
                  <Database className="h-6 w-6 text-destructive" />
                </div>
                <div>
                  <p className="font-bold text-lg text-destructive">
                    Docker socket access required
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground opacity-90 leading-relaxed">
                    This module expects `/var/run/docker.sock` access or membership in the Docker
                    group. The UI remains available with cached or mock data, but live actions need
                    daemon permissions.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <ConfirmationModal
        isOpen={removalTarget !== null}
        title={
          removalTarget
            ? `Remove ${removalTarget.resourceLabel} ${removalTarget.name}?`
            : 'Remove Docker resource?'
        }
        message={
          removalTarget?.resourceLabel === 'volume'
            ? 'This permanently removes the volume and the data stored in it. This cannot be undone.'
            : 'This action cannot be undone.'
        }
        confirmLabel={removalTarget ? `Remove ${removalTarget.resourceLabel}` : 'Remove'}
        cancelLabel={removalTarget ? `Keep ${removalTarget.resourceLabel}` : 'Cancel'}
        variant="danger"
        isLoading={removing}
        onConfirm={() => void confirmRemoval()}
        onCancel={() => setRemovalTarget(null)}
      />
    </div>
  );
}
