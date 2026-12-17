'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Database, Globe2, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { WidgetCardSkeleton } from '@/components/ui/skeleton';
import { loadInventory, type Deployment } from './inventory';
import type { ManagedDatabaseDTO } from '../types';

type DatabaseWidgetSummary = {
  running: number;
  failed: number;
  publicCount: number;
};

type DatabaseWidgetSummaryInput = Pick<ManagedDatabaseDTO, 'status' | 'publicRoute' | 'endpoint'>;

export function deriveDatabaseWidgetSummary(
  databases: DatabaseWidgetSummaryInput[]
): DatabaseWidgetSummary {
  return databases.reduce<DatabaseWidgetSummary>(
    (summary, database) => {
      if (database.status === 'running') summary.running += 1;
      if (database.status === 'failed') summary.failed += 1;
      if (database.publicRoute || database.endpoint) summary.publicCount += 1;
      return summary;
    },
    { running: 0, failed: 0, publicCount: 0 }
  );
}

export default function DatabasesWidget() {
  const [databases, setDatabases] = useState<Deployment[]>([]);
  const [loading, setLoading] = useState(true);

  const [partial, setPartial] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function load() {
      try {
        const data = await loadInventory('all', signal);
        if (signal.aborted) return;
        setDatabases(data.databases);
        setPartial(data.unavailable.length > 0);
      } catch {
        if (!signal.aborted) setPartial(true);
      } finally {
        if (!signal.aborted) {
          setLoading(false);
          timer = window.setTimeout(load, 30000);
        }
      }
    }
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, []);
  const unknownRoutes = databases.some((d) => d.managedBy?.available === false);
  const summary = useMemo(() => deriveDatabaseWidgetSummary(databases), [databases]);
  const visibleDatabases = useMemo(() => databases.slice(0, 3), [databases]);

  if (loading) return <WidgetCardSkeleton />;

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Database className="h-4 w-4 text-primary" />
            Databases
          </CardTitle>
          <a
            href="/databases"
            className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-transparent px-3 text-[11px] font-medium text-primary transition-all duration-200 hover:border-border/60 hover:bg-accent/35 hover:text-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.99]"
            aria-label="View all databases"
          >
            View all
            <ArrowRight className="h-3 w-3" />
          </a>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg bg-muted/50 p-2 text-center">
            <div className="text-lg font-bold">{databases.length}</div>
            <div className="text-[10px] text-muted-foreground">Instances</div>
          </div>
          <div className="rounded-lg bg-success/5 p-2 text-center">
            <div className="text-lg font-bold text-success">{summary.running}</div>
            <div className="text-[10px] text-muted-foreground">Running</div>
          </div>
          <div className="rounded-lg bg-warning/5 p-2 text-center">
            <div className="text-lg font-bold text-warning">
              {unknownRoutes ? '—' : summary.publicCount}
            </div>
            <div className="text-[10px] text-muted-foreground">public</div>
          </div>
        </div>

        {partial && <p className="mt-2 text-xs text-warning">Some hosts are unavailable.</p>}
        <ul className="mt-3 space-y-1.5" aria-label="Database preview">
          {visibleDatabases.map((database) => (
            <li
              key={database.nodeId + ':' + database.id}
              aria-label={`${database.name} database, ${database.status}, ${
                database.endpoint
                  ? 'hub endpoint'
                  : database.publicRoute
                    ? 'public route'
                    : database.managedBy?.available === false
                      ? 'endpoint status unavailable'
                      : 'private'
              }`}
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs"
            >
              {database.status === 'running' ? (
                <CheckCircle2 className="h-3 w-3 shrink-0 text-success" />
              ) : database.status === 'failed' ? (
                <XCircle className="h-3 w-3 shrink-0 text-destructive" />
              ) : (
                <Database className="h-3 w-3 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 truncate">{database.name}</span>
              {database.managedBy && (
                <span className="max-w-[50%] truncate text-muted-foreground">
                  Managed by {database.managedBy.name}
                </span>
              )}
              {(database.publicRoute || database.endpoint) && (
                <Badge variant="warning" className="text-[9px]">
                  <Globe2 className="h-3 w-3" />
                  {database.endpoint ? 'Hub' : 'Public'}
                </Badge>
              )}
            </li>
          ))}
          {databases.length === 0 && !partial && (
            <li className="py-2 text-center text-xs text-muted-foreground">
              No databases deployed yet
            </li>
          )}
        </ul>
      </CardContent>
    </Card>
  );
}
