'use client';
import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';

interface PreflightResult {
  id: string;
  label: string;
  status: 'pass' | 'fail' | 'warn' | 'skip' | 'unknown';
  detail?: string;
  fix?: string;
  evidence?: string;
  durationMs?: number;
}

function statusVariant(s: string): BadgeVariant {
  switch (s) {
    case 'pass':
      return 'success';
    case 'fail':
      return 'destructive';
    case 'warn':
      return 'warning';
    case 'skip':
      return 'outline';
    default:
      return 'secondary';
  }
}

export function PreflightReport() {
  const [results, setResults] = useState<PreflightResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/fleet/server/preflight', {
        method: 'POST',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const data = await res.json();
      setResults(data.results ?? []);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const grouped = (results ?? []).reduce<Record<string, PreflightResult[]>>((acc, r) => {
    acc[r.status] = acc[r.status] ?? [];
    acc[r.status].push(r);
    return acc;
  }, {});

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle>Preflight report</CardTitle>
        <Button
          onClick={run}
          disabled={busy}
          loading={busy}
          className="shrink-0 max-md:min-h-[44px]"
        >
          Run preflight
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <div
            role="alert"
            className="rounded border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive"
          >
            {error}
          </div>
        )}
        {busy && !results && (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        )}
        {!busy && !results && (
          <p className="text-sm text-muted-foreground">
            Click &quot;Run preflight&quot; to check environment readiness.
          </p>
        )}
        {results && results.length > 0 && (
          <>
            <div className="flex flex-wrap gap-2 text-xs">
              {(['pass', 'fail', 'warn', 'skip', 'unknown'] as const).map(
                (s) =>
                  grouped[s] && (
                    <Badge key={s} variant={statusVariant(s)}>
                      {s}: {grouped[s].length}
                    </Badge>
                  )
              )}
            </div>
            <div className="overflow-hidden rounded-lg border border-border/60">
              <div className="md:overflow-x-auto">
                <table aria-label="Preflight checks" className="w-full text-sm max-md:block">
                  <thead className="max-md:sr-only">
                    <tr className="border-b border-border bg-muted/35 text-left text-muted-foreground">
                      <th scope="col" className="py-2 pr-2 font-medium">
                        Check
                      </th>
                      <th scope="col" className="py-2 pr-2 font-medium">
                        Status
                      </th>
                      <th scope="col" className="py-2 pr-2 font-medium">
                        Detail
                      </th>
                      <th scope="col" className="py-2 pr-2 font-medium">
                        Fix
                      </th>
                    </tr>
                  </thead>
                  <tbody className="max-md:block max-md:divide-y max-md:divide-border/50">
                    {results.map((r) => (
                      <tr
                        key={r.id}
                        className="border-b border-border/50 last:border-none align-top transition-colors hover:bg-muted/25 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-2 max-md:border-b-0 max-md:p-3 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                      >
                        <td className="py-2 pr-2 max-md:col-start-1 max-md:row-start-1 max-md:break-words">
                          <div className="text-sm max-md:font-medium">{r.label}</div>
                          <div className="text-xs font-mono text-muted-foreground max-md:break-all">
                            {r.id}
                          </div>
                        </td>
                        <td className="py-2 pr-2 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end">
                          <Badge variant={statusVariant(r.status)}>{r.status}</Badge>
                        </td>
                        <td className="py-2 pr-2 text-xs md:max-w-[30ch] break-words max-md:col-span-full max-md:row-start-2">
                          <span
                            aria-hidden="true"
                            className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                          >
                            Detail
                          </span>
                          {r.detail ?? '—'}
                        </td>
                        <td className="py-2 pr-2 text-xs md:max-w-[30ch] break-words max-md:col-span-full max-md:row-start-3">
                          <span
                            aria-hidden="true"
                            className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                          >
                            Fix
                          </span>
                          {r.fix ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
