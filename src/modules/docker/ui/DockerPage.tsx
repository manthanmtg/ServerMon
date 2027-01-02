'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Boxes, Layers, ChartNoAxesCombined, Terminal } from 'lucide-react';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { PageSkeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import dynamic from 'next/dynamic';

import type { DockerSnapshot } from '../types';
import { DockerHeader } from './components/DockerHeader';
import { ResourceCharts } from './components/ResourceCharts';
import { ContainerTable } from './components/ContainerTable';
import { AssetManager } from './components/AssetManager';
import { DockerSidebar } from './components/DockerSidebar';

const views = [
  { name: 'Containers', icon: Boxes },
  { name: 'Assets', icon: Layers },
  { name: 'Metrics', icon: ChartNoAxesCombined },
  { name: 'Terminal', icon: Terminal },
] as const;
type DockerView = (typeof views)[number]['name'];

const IOCharts = dynamic(() => import('./components/IOCharts').then((m) => m.IOCharts), {
  ssr: false,
});
const DockerTerminal = dynamic(
  () => import('./components/DockerTerminal').then((m) => m.DockerTerminal),
  { ssr: false }
);

const DOCKER_SNAPSHOT_TIMEOUT_MS = 8000;

const IO_TIME_FORMATTER = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const NETWORK_TIME_FORMATTER = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
});

function formatHistoryTime(timestamp: string, formatter: Intl.DateTimeFormat): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? 'Invalid Date' : formatter.format(date);
}

export function buildIoHistory(
  history: DockerSnapshot['history'],
  containerId: string
): Array<{ timestamp: string; read: number; write: number }> {
  return history.map((entry) => {
    const point = entry.containers.find((container) => container.id === containerId);
    return {
      timestamp: formatHistoryTime(entry.timestamp, IO_TIME_FORMATTER),
      read: point?.blockReadBytes || 0,
      write: point?.blockWriteBytes || 0,
    };
  });
}

export function buildNetworkHistory(
  containers: DockerSnapshot['containers'],
  history: DockerSnapshot['history']
): Array<Record<string, number | string> & { timestamp: string }> {
  // Use the same container for each series even when traffic rankings change.
  const top = [...containers]
    .sort((a, b) => b.networkInBytes + b.networkOutBytes - (a.networkInBytes + a.networkOutBytes))
    .slice(0, 4);
  const topIndexById = new Map(top.map((container, index) => [container.id, index]));

  return history.map((entry) => {
    const row: Record<string, number | string> & { timestamp: string } = {
      timestamp: formatHistoryTime(entry.timestamp, NETWORK_TIME_FORMATTER),
    };
    const seen = new Set<string>();
    for (const point of entry.containers) {
      const index = topIndexById.get(point.id);
      if (index === undefined || seen.has(point.id)) continue;
      seen.add(point.id);
      row[`c${index}`] = point.networkInBytes + point.networkOutBytes;
    }
    top.forEach((container, index) => {
      row[`n${index}`] = container.name;
    });
    return row;
  });
}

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
  const [view, setView] = useState<DockerView>('Containers');
  const [terminalOpened, setTerminalOpened] = useState(false);
  const openView = useCallback((next: DockerView) => {
    if (next === 'Terminal') setTerminalOpened(true);
    setView(next);
  }, []);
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
      if (requestSequence !== snapshotRequestSequence.current) return;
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

  const topContainers = useMemo(() => {
    if (view !== 'Metrics') return [];
    return (snapshot?.containers ?? [])
      .filter((c) => c.state === 'running')
      .sort((a, b) => b.cpuPercent - a.cpuPercent)
      .slice(0, 5);
  }, [snapshot, view]);

  const selectedContainer = useMemo(
    () => selectDockerContainer(snapshot?.containers ?? [], selectedContainerId),
    [selectedContainerId, snapshot?.containers]
  );

  const ioHistory = useMemo(() => {
    if (view !== 'Metrics' || !snapshot?.history || !selectedContainer?.id) return [];
    return buildIoHistory(snapshot.history, selectedContainer.id);
  }, [selectedContainer?.id, snapshot?.history, view]);

  const networkHistory = useMemo(() => {
    if (view !== 'Metrics' || !snapshot?.containers || !snapshot.history) return [];
    return buildNetworkHistory(snapshot.containers, snapshot.history);
  }, [snapshot?.containers, snapshot?.history, view]);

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

  const handleLogs = useCallback(
    (id: string, name: string) => {
      openView('Terminal');
      setSelectedContainerId(id);
      setTerminalCommand(`docker logs -f ${name}\n`);
    },
    [openView]
  );

  const handleExec = useCallback(
    (id: string, name: string) => {
      openView('Terminal');
      setSelectedContainerId(id);
      setTerminalCommand(`docker exec -it ${name} sh\n`);
    },
    [openView]
  );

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

  const hasHistory = useMemo(
    () =>
      view === 'Metrics' &&
      Boolean(snapshot?.containers.length) &&
      Boolean(snapshot?.history.some((entry) => entry.containers.length > 0)),
    [snapshot?.containers.length, snapshot?.history, view]
  );

  if (loading) {
    return <PageSkeleton statCards={3} />;
  }

  return (
    <div className="@container min-w-0 space-y-4 pb-8" data-testid="docker-page">
      <DockerHeader
        snapshot={snapshot}
        refreshMs={refreshMs}
        onRefreshChange={setRefreshMs}
        onRefreshNow={handleRefreshNow}
      />

      {!snapshot?.daemonReachable && (
        <p
          role="status"
          className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
        >
          {snapshot
            ? 'Docker socket access required. Check permissions for /var/run/docker.sock. Live actions are unavailable.'
            : 'Could not load the Docker host. Refresh to retry.'}
        </p>
      )}
      <nav aria-label="Docker views" className="flex border-b border-border">
        {views.map(({ name, icon: Icon }) => (
          <button
            key={name}
            type="button"
            aria-pressed={view === name}
            onClick={() => openView(name)}
            className={`flex flex-1 items-center justify-center gap-2 border-b-2 min-h-11 py-3 text-xs font-medium focus-visible:outline-primary @min-[30rem]:flex-none @min-[30rem]:px-4 @min-[30rem]:text-sm ${view === name ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
          >
            <Icon className="hidden size-4 @min-[30rem]:block" />
            {name}
          </button>
        ))}
      </nav>
      <div hidden={view !== 'Containers'} className="space-y-4">
        <ContainerTable
          snapshot={snapshot}
          expandedId={expandedId}
          pendingActionId={pendingActionId}
          onExpand={setExpandedId}
          onAction={handleContainerAction}
          onLogs={handleLogs}
          onExec={handleExec}
        />

        {snapshot && <DockerSidebar snapshot={snapshot} />}
      </div>
      {view === 'Assets' && (
        <AssetManager
          images={snapshot?.images || []}
          volumes={snapshot?.volumes || []}
          networks={snapshot?.networks || []}
          onDelete={requestAssetRemoval}
        />
      )}
      {view === 'Metrics' &&
        (topContainers.length || hasHistory ? (
          <>
            {topContainers.length > 0 && <ResourceCharts topContainers={topContainers} />}
            {hasHistory ? (
              <IOCharts
                snapshot={snapshot}
                selectedContainer={selectedContainer}
                ioHistory={ioHistory}
                networkHistory={networkHistory}
                onContainerChange={setSelectedContainerId}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Waiting for the first I/O sample…</p>
            )}
          </>
        ) : (
          <p className="rounded-xl border border-border py-10 text-center text-sm text-muted-foreground">
            {snapshot?.daemonReachable
              ? 'Metrics will appear when a container is running.'
              : 'Metrics unavailable.'}
          </p>
        ))}
      {terminalOpened && (
        <div hidden={view !== 'Terminal'}>
          <DockerTerminal
            terminalCommand={terminalCommand}
            sessionId={sessionId}
            onCommandChange={setTerminalCommand}
          />
        </div>
      )}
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
