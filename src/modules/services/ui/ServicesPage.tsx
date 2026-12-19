'use client';

import { useCallback, useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { PageSkeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import { useServicesSnapshot } from './useServicesSnapshot';
import { ServicesAlertsPanel, ServicesTimersPanel } from './components/ServicesActivity';
import type { ServiceAction, ServicesSortDir, ServicesSortField } from './components/ServicesTable';
import { ServicesViewTabs, type ViewTab } from './components/ServicesViewTabs';
import { ServicesSummaryGrid } from './components/ServicesSummaryGrid';
import { ServicesChartsPanel } from './components/ServicesChartsPanel';
import { ServicesTable, ServiceSortControls } from './components/ServicesTable';

type FilterStatus = 'all' | 'running' | 'failed' | 'inactive' | 'exited' | 'enabled' | 'disabled';

const controlClass =
  'min-h-11 min-w-0 rounded-lg border border-border bg-card px-3 text-sm focus-visible:outline-primary';

export default function ServicesPage() {
  const { toast } = useToast();
  const [refreshMs, setRefreshMs] = useState(5000);
  const { snapshot, error, refreshing, refresh } = useServicesSnapshot(refreshMs);
  const [filter, setFilter] = useState<FilterStatus>('all');
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<ServicesSortField>('name');
  const [sortDir, setSortDir] = useState<ServicesSortDir>('asc');
  const [expandedService, setExpandedService] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<ViewTab>('Services');

  const normalizedSearch = search.trim().toLowerCase();
  const filteredServices = useMemo(() => {
    if (!snapshot) return [];
    let list = snapshot.services;

    if (filter !== 'all') {
      list = list.filter((s) => {
        if (filter === 'running') return s.subState === 'running';
        if (filter === 'failed') return s.activeState === 'failed';
        if (filter === 'inactive') return s.activeState === 'inactive';
        if (filter === 'exited') return s.subState === 'exited';
        return filter === 'enabled' ? s.enabled : !s.enabled;
      });
    }

    if (normalizedSearch) {
      list = list.filter((s) => {
        const name = s.name.toLowerCase();
        const description = s.description.toLowerCase();
        return name.includes(normalizedSearch) || description.includes(normalizedSearch);
      });
    }

    const sorted = [...list].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'name':
          cmp = a.name.localeCompare(b.name);
          break;
        case 'status':
          cmp = a.activeState.localeCompare(b.activeState);
          break;
        case 'cpu':
          cmp = a.cpuPercent - b.cpuPercent;
          break;
        case 'memory':
          cmp = a.memoryBytes - b.memoryBytes;
          break;
        case 'uptime':
          cmp = a.uptimeSeconds - b.uptimeSeconds;
          break;
        case 'restarts':
          cmp = a.restartCount - b.restartCount;
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return sorted;
  }, [snapshot, filter, normalizedSearch, sortField, sortDir]);

  const toggleSort = useCallback(
    (field: ServicesSortField) => {
      if (sortField === field) {
        setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortField(field);
        setSortDir(field === 'name' ? 'asc' : 'desc');
      }
    },
    [sortField]
  );

  const runAction = useCallback(
    async (serviceName: string, action: ServiceAction) => {
      setPendingAction(`${serviceName}:${action}`);
      try {
        const response = await fetch(
          `/api/modules/services/${encodeURIComponent(serviceName)}/action`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action }),
          }
        );
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || 'Failed to execute action');
        }
        toast({ title: `${action} ${serviceName}`, description: data.message, variant: 'success' });
        await refresh();
      } catch (error: unknown) {
        toast({
          title: `${action} failed`,
          description: error instanceof Error ? error.message : 'Unknown error',
          variant: 'destructive',
        });
      } finally {
        setPendingAction(null);
      }
    },
    [refresh, toast]
  );

  if (!snapshot) {
    return error ? (
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
        <p role="alert">Could not load service data.</p>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void refresh()}
          className={cn(controlClass, 'hover:bg-accent')}
        >
          Retry
        </button>
      </Card>
    ) : (
      <div role="status">
        <span className="sr-only">Loading services…</span>
        <PageSkeleton statCards={4} />
      </div>
    );
  }

  const live = snapshot.source === 'systemd' && snapshot.systemdAvailable;
  return (
    <div className="@container min-w-0 space-y-3" data-testid="services-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant={live && !error ? 'success' : 'warning'}>
            {live ? 'systemd' : 'Mock mode'}
          </Badge>
          <time className="@max-[28rem]:sr-only" dateTime={snapshot.timestamp}>
            Updated {new Date(snapshot.timestamp).toLocaleTimeString()}
          </time>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="@max-[32rem]:sr-only">Auto refresh</span>
            <select
              className={cn(controlClass, 'h-11 text-foreground')}
              value={refreshMs}
              onChange={(event) => setRefreshMs(Number(event.target.value))}
            >
              {[3, 5, 10, 30].map((seconds) => (
                <option key={seconds} value={seconds * 1000}>
                  {seconds} sec
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            aria-label="Refresh now"
            aria-busy={refreshing}
            title="Refresh now"
            onClick={() => void refresh()}
            className={cn(
              controlClass,
              'flex min-w-11 items-center justify-center gap-2 hover:bg-accent'
            )}
          >
            <RefreshCw
              aria-hidden="true"
              className={cn('size-4', refreshing && 'motion-safe:animate-spin')}
            />
            <span className="@max-[32rem]:sr-only">Refresh now</span>
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-warning">
          Refresh failed. Showing the last available snapshot.
        </p>
      )}
      <ServicesSummaryGrid summary={snapshot.summary} />
      <ServicesViewTabs
        alertsCount={snapshot.alerts.length}
        selectedTab={viewTab}
        onTabChange={setViewTab}
      >
        {viewTab === 'Services' && (
          <>
            <div className="flex flex-wrap gap-2">
              <label className="relative min-w-0 flex-[1_1_15rem]">
                <Search
                  aria-hidden="true"
                  className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  type="search"
                  placeholder="Search services..."
                  aria-label="Search services"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className={cn(controlClass, 'w-full pl-9 text-base @min-[34rem]:text-sm')}
                />
              </label>
              <select
                aria-label="Filter services"
                className={cn(controlClass, 'grow @min-[28rem]:grow-0')}
                value={filter}
                onChange={(event) => setFilter(event.target.value as FilterStatus)}
              >
                <option value="all">All services</option>
                <option value="running">Running</option>
                <option value="failed">Failed</option>
                <option value="inactive">Inactive</option>
                <option value="exited">Exited</option>
                <option value="enabled">Enabled</option>
                <option value="disabled">Disabled</option>
              </select>
              <ServiceSortControls
                sortField={sortField}
                sortDir={sortDir}
                onToggleSort={toggleSort}
              />
              {(search || filter !== 'all') && (
                <button
                  type="button"
                  className={cn(controlClass, 'hover:bg-accent')}
                  onClick={() => {
                    setFilter('all');
                    setSearch('');
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>
            <ServicesTable
              services={filteredServices}
              totalServices={snapshot.summary.total}
              expandedService={expandedService}
              pendingAction={pendingAction}
              sortField={sortField}
              sortDir={sortDir}
              onToggleExpanded={setExpandedService}
              onToggleSort={toggleSort}
              onRunAction={runAction}
            />
          </>
        )}
        {viewTab === 'Resources' && <ServicesChartsPanel snapshot={snapshot} />}
        {viewTab === 'Timers' && <ServicesTimersPanel timers={snapshot.timers} />}
        {viewTab === 'Alerts' && <ServicesAlertsPanel alerts={snapshot.alerts} />}
      </ServicesViewTabs>
    </div>
  );
}
