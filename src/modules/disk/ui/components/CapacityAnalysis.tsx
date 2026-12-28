'use client';

import { memo, useEffect, useState, type FormEvent } from 'react';
import { LoaderCircle, Maximize2, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { formatBytes } from '@/lib/utils';
import type { DiskExplorerEntry, DiskExplorerScan } from '../../explorer-types';
import type { DiskSettings } from '../DiskSettingsModal';
import { CapacityBody } from './CapacityBody';

const endpoint = '/api/modules/disk/explorer';
const POLL_MS = 1000;

interface ScanLocation {
  id: string;
  offset: number;
}

interface DeletionPreview {
  token: string;
  size: number;
  modifiedAt: number;
}

interface DeleteConfirmation extends DeletionPreview {
  id: string;
  entry: DiskExplorerEntry;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null);
    const message =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : 'Disk explorer request failed.';
    throw new Error(message);
  }
  return response.json();
}

function send<T>(method: 'POST' | 'DELETE', body: object) {
  return request<T>(endpoint, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export const CapacityAnalysis = memo(function CapacityAnalysis({
  settings,
}: {
  settings: DiskSettings;
}) {
  const [scanPath, setScanPath] = useState('/');
  const [location, setLocation] = useState<ScanLocation | null>(null);
  const [scan, setScan] = useState<DiskExplorerScan | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmation, setConfirmation] = useState<DeleteConfirmation | null>(null);
  const [expanded, setExpanded] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    if (!location) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const params = new URLSearchParams({ id: location.id, offset: String(location.offset) });

    async function load() {
      try {
        const result = await request<DiskExplorerScan>(endpoint + '?' + params, {
          signal: controller.signal,
          cache: 'no-store',
        });
        if (controller.signal.aborted) return;
        setScan(result);
        if (result.status === 'scanning') timer = setTimeout(load, POLL_MS);
      } catch (error) {
        if (!controller.signal.aborted) {
          setError(error instanceof Error ? error.message : 'Could not load scan results.');
        }
      }
    }

    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [location]);

  async function startScan(path: string) {
    setStarting(true);
    setError('');
    setLocation(null);
    setScan(null);
    try {
      const result = await send<DiskExplorerScan>('POST', { action: 'scan', path });
      setLocation({ id: result.id, offset: 0 });
      setScan(result);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not start the scan.');
    } finally {
      setStarting(false);
    }
  }

  function submitScan(event: FormEvent) {
    event.preventDefault();
    if (scanPath.trim()) void startScan(scanPath);
  }

  function browse(directory: string) {
    void startScan(directory);
  }

  function changePage(offset: number) {
    if (!location || mutationPending) return;
    setError('');
    setScan(null);
    setLocation({ id: location.id, offset });
  }

  async function prepareDeletion(entry: DiskExplorerEntry) {
    if (!location || preparing || confirmation) return;
    setPreparing(true);
    try {
      const preview = await send<DeletionPreview>('POST', {
        action: 'prepare-delete',
        id: location.id,
        path: entry.path,
      });
      setConfirmation({ ...preview, id: location.id, entry });
    } catch (error) {
      toast({
        title: 'Could not prepare deletion',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setPreparing(false);
    }
  }

  async function confirmDeletion() {
    if (!confirmation || deleting || scan?.status !== 'ready') return;
    setDeleting(true);
    try {
      await send('DELETE', { id: confirmation.id, token: confirmation.token });
      toast({ title: 'Entry deleted', variant: 'success' });
    } catch (error) {
      toast({
        title: 'Deletion failed',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setConfirmation(null);
      setDeleting(false);
      await startScan(scan.rootPath);
    }
  }

  const listing = scan?.status === 'ready' ? scan.listing : null;
  const failure = error || (scan?.status === 'failed' ? scan.error : '');
  const loading =
    starting || (!failure && Boolean(location) && (!scan || scan.status === 'scanning'));
  const loadingText =
    !failure && loading
      ? scan?.status === 'scanning' || starting
        ? 'Scanning disk usage…'
        : 'Loading directory…'
      : null;
  const mutationPending = preparing || Boolean(confirmation) || deleting;
  const formatSize = (size: number) => formatBytes(size, settings.unitSystem);

  return (
    <Card className="min-w-0 border-border/50 bg-card/50 shadow-sm">
      <CardHeader className="flex flex-col gap-3 pb-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <CardTitle className="text-sm font-semibold">Capacity Analysis</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">Explore disk usage by directory.</p>
        </div>
        <form onSubmit={submitScan} className="flex w-full items-center gap-2 sm:w-auto">
          <Input
            aria-label="Scan directory"
            value={scanPath}
            onChange={(event) => setScanPath(event.target.value)}
            className="h-11 min-w-0 flex-1 bg-secondary/20 font-mono text-xs sm:w-36"
            placeholder="/path"
            disabled={mutationPending}
            required
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            disabled={loading || mutationPending}
            className="h-11 gap-2"
          >
            {loading ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="size-4" aria-hidden="true" />
            )}
            Scan
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Expand capacity analysis"
            title="Open the cleanup view"
            disabled={!listing || loading || mutationPending}
            onClick={() => setExpanded(true)}
            className="size-11 text-muted-foreground hover:text-foreground"
          >
            <Maximize2 className="size-4" aria-hidden="true" />
          </Button>
        </form>
      </CardHeader>
      <CardContent className="space-y-3 pt-4">
        <CapacityBody
          preparing={preparing}
          failure={failure}
          loadingText={loadingText}
          listing={listing}
          mutationPending={mutationPending}
          expanded={false}
          formatSize={formatSize}
          onBrowse={browse}
          onPage={changePage}
          onPrepareDeletion={(entry) => void prepareDeletion(entry)}
        />
      </CardContent>
      <Dialog
        open={expanded}
        onOpenChange={setExpanded}
        size="fullscreen"
        title="Capacity Analysis"
        description={
          listing ? listing.path : failure ? 'Clean up disk space from a wider view.' : undefined
        }
        closeLabel="Close capacity analysis"
      >
        <CapacityBody
          preparing={preparing}
          failure={failure}
          loadingText={loadingText}
          listing={listing}
          mutationPending={mutationPending}
          expanded
          formatSize={formatSize}
          onBrowse={browse}
          onPage={changePage}
          onPrepareDeletion={(entry) => void prepareDeletion(entry)}
        />
      </Dialog>
      {confirmation && (
        <ConfirmationModal
          isOpen
          title={
            confirmation.entry.kind === 'directory' ? 'Delete this folder?' : 'Delete this file?'
          }
          message={
            'Permanently delete this ' +
            (confirmation.entry.kind === 'directory' ? 'folder and all of its contents' : 'file') +
            '? It occupies ' +
            formatSize(confirmation.size) +
            ' on disk. Last modified ' +
            new Date(confirmation.modifiedAt * 1000).toLocaleString() +
            '.'
          }
          description={confirmation.entry.path}
          confirmLabel="Delete permanently"
          onConfirm={() => void confirmDeletion()}
          onCancel={() => setConfirmation(null)}
          isLoading={deleting}
        />
      )}
    </Card>
  );
});
