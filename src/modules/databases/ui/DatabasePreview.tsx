'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, Database, RefreshCw, Table2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { previewResponse, type PreviewRequest, type PreviewResponse } from '../preview';

export default function DatabasePreview({
  databaseId,
  nodeId,
}: {
  databaseId: string;
  nodeId: string;
}) {
  const [request, setRequest] = useState<PreviewRequest>({ offset: 0 });
  const [data, setData] = useState<PreviewResponse>();
  const [error, setError] = useState('');
  const [catalogOffset, setCatalogOffset] = useState(0);
  const { table, offset } = request;
  const back = '/databases?nodeId=' + encodeURIComponent(nodeId);
  const busy = !data && !error;
  const pageSize = table ? 10 : 50;
  const label = data?.engine === 'mongo' ? 'Collections' : 'Tables';
  function load(next: PreviewRequest) {
    setData(undefined);
    setError('');
    setRequest({ ...next });
  }
  useEffect(() => {
    const controller = new AbortController();
    async function browse() {
      try {
        const response = await fetch(
          '/api/modules/databases/' +
            encodeURIComponent(databaseId) +
            '/explore/preview?nodeId=' +
            encodeURIComponent(nodeId),
          {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]),
          }
        );
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Could not load preview.');
        const result = previewResponse.parse(body);
        if (!controller.signal.aborted) setData(result);
      } catch (e) {
        if (!controller.signal.aborted)
          setError(
            e instanceof Error && e.name === 'Error'
              ? e.message
              : 'Could not load preview. Check the database host and retry.'
          );
      }
    }
    void browse();
    return () => controller.abort();
  }, [databaseId, nodeId, request]);

  return (
    <section className="mx-auto max-w-5xl space-y-5 py-3">
      <a
        className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary"
        href={back}
      >
        <ArrowLeft className="size-4" /> Databases
      </a>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Database className="size-4" /> Read-only preview {nodeId !== 'hub' && '· Fleet'}
          </div>
          <h2 className="mt-1 text-xl font-semibold [overflow-wrap:anywhere]">
            {table
              ? [table.namespace, table.name].filter(Boolean).join('.')
              : (data?.database ?? 'Database Explorer')}
          </h2>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => load(request)}>
          <RefreshCw className="size-4" />
          {error ? 'Retry' : 'Refresh'}
        </Button>
      </div>
      {table && (
        <Button variant="ghost" onClick={() => load({ offset: catalogOffset })}>
          <ArrowLeft className="size-4" />
          Back to catalog
        </Button>
      )}
      {busy && <p role="status">Loading preview…</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {data && (
        <>
          {table ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Sample from {data.database} · Long records end in … and order may change between
                pages.
              </p>
              {!data.rows.length && <p>No records on this page.</p>}
              {data.rows.map((text, i) => (
                <div
                  className="flex min-w-0 gap-3 rounded-lg border border-border bg-card p-3"
                  key={offset + i}
                >
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {offset + i + 1}
                  </span>
                  <pre className="min-w-0 whitespace-pre-wrap font-mono text-xs leading-5 [overflow-wrap:anywhere]">
                    {text}
                  </pre>
                </div>
              ))}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <h3 className="bg-muted/50 px-4 py-3 text-sm font-medium">{label}</h3>
              {!data.tables.length && (
                <p className="p-4 text-sm text-muted-foreground">
                  No supported {label.toLowerCase()} on this page.
                </p>
              )}
              {data.tables.map((t) => (
                <button
                  type="button"
                  key={JSON.stringify(t)}
                  className="flex min-h-12 w-full items-center gap-3 border-t border-border px-4 py-3 text-left text-sm hover:bg-muted focus-visible:bg-muted"
                  onClick={() => {
                    setCatalogOffset(offset);
                    load({ offset: 0, table: t });
                  }}
                >
                  <Table2 className="size-4 shrink-0 text-primary" />
                  <span className="[overflow-wrap:anywhere]">
                    {[t.namespace, t.name].filter(Boolean).join('.')}
                  </span>
                </button>
              ))}
            </div>
          )}
          {(data.more || offset > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                variant="outline"
                disabled={!offset}
                onClick={() => load({ table, offset: offset - pageSize })}
              >
                Previous
              </Button>
              <span className="text-sm">Page {offset / pageSize + 1}</span>
              <Button
                variant="outline"
                disabled={!data.more || offset >= 10000}
                onClick={() => load({ table, offset: offset + pageSize })}
              >
                Next
              </Button>
            </div>
          )}
          {offset >= 10000 && data.more && (
            <p className="text-sm text-muted-foreground">
              Preview limit reached. Use a database client to browse further.
            </p>
          )}
        </>
      )}
    </section>
  );
}
