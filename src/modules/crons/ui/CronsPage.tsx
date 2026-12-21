'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Clock,
  FolderOpen,
  LoaderCircle,
  History,
  SlidersHorizontal,
  Plus,
  RefreshCcw,
  Search,
  Terminal,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { cn } from '@/lib/utils';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { CronJob, CronRunStatus, CronsSnapshot } from '../types';
import { CronSummaryCards } from './components/CronSummaryCards';
import { CronFormModal } from './components/CronFormModal';
import { PastRunsPanel } from './components/PastRunsPanel';
import { CronJobRow, type CronJobPendingAction } from './components/CronJobRow';
import { SystemDirsPanel } from './components/SystemDirsPanel';
import { SystemLogsPanel } from './components/SystemLogsPanel';
import { RunOutputModal } from './components/RunOutputModal';
import {
  filterCronJobs,
  withNextRunTimestamps,
  type FilterSource,
  type FilterStatus,
  type SortField,
  type SortDir,
} from './jobFiltering';

const viewTabs = [
  { tab: 'jobs', icon: Clock, label: 'jobs', shortLabel: 'Jobs' },
  { tab: 'system', icon: FolderOpen, label: 'system', shortLabel: 'System' },
  { tab: 'manual', icon: History, label: 'manual run history', shortLabel: 'History' },
  { tab: 'logs', icon: Terminal, label: 'system logs', shortLabel: 'Logs' },
] as const;

type ViewTab = (typeof viewTabs)[number]['tab'];

const sortLabels: Record<SortField, string> = {
  command: 'Command',
  expression: 'Schedule',
  user: 'User',
  source: 'Source',
  nextRun: 'Next run',
};

const controlStyle =
  'h-11 min-w-0 rounded-lg border border-border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export default function CronsPage() {
  const { toast } = useToast();
  const [snapshot, setSnapshot] = useState<CronsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);

  const [refreshing, setRefreshing] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [refreshMs, setRefreshMs] = useState(30000);
  const [filterSource, setFilterSource] = useState<FilterSource>('all');
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('all');
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('command');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [expandedJob, setExpandedJob] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<ViewTab>('jobs');
  const [pendingAction, setPendingAction] = useState<{
    jobId: string;
    action: CronJobPendingAction;
  } | null>(null);
  const [modal, setModal] = useState<{ mode: 'create' | 'edit'; job?: CronJob } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeRun, setActiveRun] = useState<CronRunStatus | null>(null);
  const [loadingRunOutput, setLoadingRunOutput] = useState(false);
  const [runPolling, setRunPolling] = useState(false);
  const activeRunIdRef = useRef<string | null>(null);

  // Confirmation states
  const [confirmRun, setConfirmRun] = useState<CronJob | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<CronJob | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CronJob | null>(null);

  const closeRunOutput = useCallback(() => {
    activeRunIdRef.current = null;
    setActiveRun(null);
    setLoadingRunOutput(false);
    setRunPolling(false);
  }, []);

  const showRunOutput = useCallback(
    async (run: CronRunStatus) => {
      activeRunIdRef.current = run.runId;
      setActiveRun(run);
      if (run.status === 'running') {
        setLoadingRunOutput(false);
        setRunPolling(true);
        return;
      }

      setRunPolling(false);
      if (run.stdout || run.stderr) {
        setLoadingRunOutput(false);
        return;
      }

      // Fetch full details for completed runs that don't have output (from history list)
      setLoadingRunOutput(true);
      try {
        const res = await resilientFetch(
          `/api/modules/crons/${encodeURIComponent(run.jobId)}/run?runId=${encodeURIComponent(run.runId)}`,
          {
            timeout: 5000,
            retries: 1,
            retryDelay: 500,
          }
        );
        const payload = await safeJson<CronRunStatus & { error?: string }>(res);
        if (activeRunIdRef.current !== run.runId) return;
        if (!res.ok) {
          throw new Error(payload?.error || 'Unable to load run output');
        }
        if (payload) {
          setActiveRun(payload);
        }
      } catch (error: unknown) {
        if (activeRunIdRef.current !== run.runId) return;
        toast({
          title: 'Could not load run output',
          description: error instanceof Error ? error.message : 'Unable to load run output',
          variant: 'destructive',
        });
      } finally {
        if (activeRunIdRef.current === run.runId) {
          setLoadingRunOutput(false);
        }
      }
    },
    [toast]
  );

  const loadSnapshot = useCallback(async () => {
    const response = await resilientFetch('/api/modules/crons', {
      cache: 'no-store',
      timeout: 10000,
      retries: 2,
      retryDelay: 1000,
      retryOnStatuses: [502, 503, 504],
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to fetch crons data');
    }
    setSnapshot(data);
  }, []);

  useEffect(() => {
    let active = true;
    loadSnapshot()
      .catch((error: unknown) => {
        if (active) {
          toast({
            title: 'Crons snapshot failed',
            description: error instanceof Error ? error.message : 'Unknown error',
            variant: 'destructive',
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [loadSnapshot, toast]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      loadSnapshot().catch(() => {});
    }, refreshMs);

    return () => window.clearInterval(interval);
  }, [loadSnapshot, refreshMs]);

  const jobsWithNextRun = useMemo(() => {
    if (!snapshot) return [];
    return withNextRunTimestamps(snapshot.jobs);
  }, [snapshot]);

  const filteredJobs = useMemo(
    () =>
      filterCronJobs(jobsWithNextRun, {
        source: filterSource,
        status: filterStatus,
        search,
        sortField,
        sortDir,
      }),
    [jobsWithNextRun, filterSource, filterStatus, search, sortField, sortDir]
  );

  const toggleSort = useCallback(
    (field: SortField) => {
      if (sortField === field) {
        setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortField(field);
        setSortDir(field === 'command' ? 'asc' : 'desc');
      }
    },
    [sortField]
  );

  const renderSortIcon = useCallback(
    (field: SortField) => {
      if (sortField !== field) return <ArrowUpDown className="w-3 h-3 text-muted-foreground/50" />;
      return sortDir === 'asc' ? (
        <ArrowUp className="w-3 h-3" />
      ) : (
        <ArrowDown className="w-3 h-3" />
      );
    },
    [sortDir, sortField]
  );

  const toggleExpandedJob = useCallback((jobId: string) => {
    setExpandedJob((current) => (current === jobId ? null : jobId));
  }, []);

  const openToggleModal = useCallback((job: CronJob) => {
    setConfirmToggle(job);
  }, []);

  const openEditModal = useCallback((job: CronJob) => {
    setModal({ mode: 'edit', job });
  }, []);

  const openRunModal = useCallback((job: CronJob) => {
    setConfirmRun(job);
  }, []);

  const openDeleteModal = useCallback((job: CronJob) => {
    setConfirmDelete(job);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const copyExpression = useCallback(
    async (job: CronJob) => {
      try {
        await navigator.clipboard.writeText(job.expression);
        setCopiedId(job.id);
        if (copyTimerRef.current !== null) {
          clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedId((current) => (current === job.id ? null : current));
        }, 1500);
      } catch {
        toast({
          title: 'Could not copy schedule',
          description: job.expression,
          variant: 'destructive',
        });
      }
    },
    [toast]
  );

  async function toggleJob(job: CronJob) {
    setConfirmToggle(null);
    setPendingAction({ jobId: job.id, action: 'toggle' });
    try {
      const response = await resilientFetch(`/api/modules/crons/${job.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !job.enabled }),
        timeout: 10000,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed');
      toast({
        title: job.enabled ? 'Job disabled' : 'Job enabled',
        description: data.message,
        variant: 'success',
      });
      await loadSnapshot();
    } catch (error: unknown) {
      toast({
        title: 'Toggle failed',
        description: error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function deleteJob(job: CronJob) {
    setConfirmDelete(null);
    setPendingAction({ jobId: job.id, action: 'delete' });
    try {
      const response = await resilientFetch(`/api/modules/crons/${job.id}`, {
        method: 'DELETE',
        timeout: 10000,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed');
      toast({ title: 'Job deleted', description: data.message, variant: 'success' });
      await loadSnapshot();
    } catch (error: unknown) {
      toast({
        title: 'Delete failed',
        description: error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function runJobNow(job: CronJob) {
    setConfirmRun(null);
    setPendingAction({ jobId: job.id, action: 'run' });
    try {
      const response = await fetch(`/api/modules/crons/${job.id}/run`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed');
      toast({ title: 'Run triggered', description: `PID ${data.run.pid}`, variant: 'success' });
      setActiveRun(data.run);
      activeRunIdRef.current = data.run.runId;
      setLoadingRunOutput(false);
      setRunPolling(true);
    } catch (error: unknown) {
      toast({
        title: 'Run failed',
        description: error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setPendingAction(null);
    }
  }

  // Poll active run status
  useEffect(() => {
    if (!runPolling || !activeRun) return;
    if (activeRun.status !== 'running') {
      setRunPolling(false);
      return;
    }
    const interval = window.setInterval(async () => {
      try {
        const res = await resilientFetch(
          `/api/modules/crons/${encodeURIComponent(activeRun.jobId)}/run?runId=${encodeURIComponent(activeRun.runId)}`,
          { timeout: 5000, retries: 1, retryDelay: 500 }
        );
        if (res.ok && activeRunIdRef.current === activeRun.runId) {
          const data: CronRunStatus = await res.json();
          setActiveRun(data);
          if (data.status !== 'running') {
            setRunPolling(false);
          }
        }
      } catch {
        /* ignore polling errors */
      }
    }, 1500);
    return () => window.clearInterval(interval);
  }, [runPolling, activeRun]);

  async function handleCreateSubmit(data: {
    minute: string;
    hour: string;
    dayOfMonth: string;
    month: string;
    dayOfWeek: string;
    command: string;
    comment?: string;
  }) {
    const response = await fetch('/api/modules/crons/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Failed');
    toast({ title: 'Job created', description: result.message, variant: 'success' });
    setModal(null);
    await loadSnapshot();
  }

  async function handleEditSubmit(
    jobId: string,
    data: {
      minute: string;
      hour: string;
      dayOfMonth: string;
      month: string;
      dayOfWeek: string;
      command: string;
      comment?: string;
    }
  ) {
    const response = await resilientFetch(`/api/modules/crons/${jobId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      timeout: 10000,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Failed');
    toast({ title: 'Job updated', description: result.message, variant: 'success' });
    setModal(null);
    await loadSnapshot();
  }

  if (loading) {
    return (
      <div
        role="status"
        aria-label="Loading cron jobs"
        className="flex min-h-[70vh] items-center justify-center"
      >
        <LoaderCircle className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const hasFilters = filterSource !== 'all' || filterStatus !== 'all' || Boolean(search);
  function clearFilters() {
    setSearch('');
    setFilterSource('all');
    setFilterStatus('all');
  }

  async function refreshNow() {
    setRefreshing(true);
    try {
      await loadSnapshot();
    } catch (error) {
      toast({
        title: 'Refresh failed',
        description: error instanceof Error ? error.message : 'Unable to load jobs',
        variant: 'destructive',
      });
    } finally {
      setRefreshing(false);
    }
  }

  const sortButton = (field: SortField) => (
    <button
      type="button"
      className={cn(
        'inline-flex min-h-11 items-center gap-1 font-medium hover:text-foreground',
        sortField === field && 'text-foreground'
      )}
      aria-label={
        sortField === field
          ? `${sortLabels[field]}, sorted ${sortDir === 'asc' ? 'ascending' : 'descending'}`
          : `Sort by ${sortLabels[field]}`
      }
      onClick={() => toggleSort(field)}
    >
      {sortLabels[field]} {renderSortIcon(field)}
    </button>
  );

  return (
    <div className="@container space-y-3 sm:space-y-4" data-testid="crons-page">
      <header className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 @2xl:grid-cols-[1fr_auto_auto] @2xl:gap-x-3">
        <h2 className="text-xl font-semibold tracking-tight @lg:text-2xl">
          Cron Jobs<span className="hidden @sm:inline"> Manager</span>
        </h2>
        <div className="col-start-1 row-start-2 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {snapshot && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={cn(
                    'size-2 rounded-full',
                    snapshot.crontabAvailable ? 'bg-success' : 'bg-warning'
                  )}
                />
                {snapshot.crontabAvailable ? (
                  <>
                    <span className="hidden @sm:inline">Crontab</span>Connected
                  </>
                ) : (
                  'Mock mode'
                )}
              </span>
              {snapshot.timestamp && (
                <time
                  dateTime={snapshot.timestamp}
                  className="hidden border-l border-border pl-2 @xl:inline"
                >
                  Updated {new Date(snapshot.timestamp).toLocaleTimeString()}
                </time>
              )}
            </>
          )}
        </div>
        <label className="col-start-2 row-start-2 ml-auto flex min-h-11 items-center gap-1 text-xs text-muted-foreground @2xl:row-span-2 @2xl:row-start-1">
          Auto-refresh
          <select
            aria-label="Auto-refresh interval"
            className="h-11 rounded-lg bg-background font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            value={refreshMs}
            onChange={(e) => setRefreshMs(Number(e.target.value))}
          >
            <option value="10000">10 sec</option>
            <option value="30000">30 sec</option>
            <option value="60000">1 min</option>
            <option value="300000">5 min</option>
          </select>
        </label>
        <div className="col-start-2 row-start-1 flex items-center gap-2 @2xl:col-start-3 @2xl:row-span-2">
          <Button
            variant="outline"
            aria-label="Refresh now"
            title="Refresh now"
            disabled={refreshing}
            onClick={refreshNow}
            className="h-11 px-3"
          >
            <RefreshCcw className={cn('size-4', refreshing && 'animate-spin')} />
            <span className="hidden @3xl:inline">Refresh now</span>
          </Button>
          <Button onClick={() => setModal({ mode: 'create' })} className="h-11 gap-1.5 px-3">
            <Plus className="size-4" />
            New Job
          </Button>
        </div>
      </header>

      {snapshot ? (
        <CronSummaryCards summary={snapshot.summary} />
      ) : (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"
        >
          Couldn’t load cron jobs. Use Refresh now to try again.
        </p>
      )}

      <div
        role="tablist"
        aria-label="Cron views"
        className="grid grid-cols-4 border-b border-border @xl:flex @xl:gap-5"
      >
        {viewTabs.map(({ tab, icon: Icon, label, shortLabel }, index) => (
          <button
            key={tab}
            type="button"
            id={`cron-view-tab-${tab}`}
            role="tab"
            aria-label={label}
            aria-selected={viewTab === tab}
            aria-controls={`cron-view-panel-${tab}`}
            tabIndex={viewTab === tab ? 0 : -1}
            onClick={() => setViewTab(tab)}
            onKeyDown={(event) => {
              const nextIndex = {
                ArrowLeft: index - 1,
                ArrowRight: index + 1,
                Home: 0,
                End: viewTabs.length - 1,
              }[event.key];
              if (nextIndex === undefined) return;
              event.preventDefault();
              const next = viewTabs[(nextIndex + viewTabs.length) % viewTabs.length].tab;
              setViewTab(next);
              document.getElementById(`cron-view-tab-${next}`)?.focus();
            }}
            className={cn(
              'flex min-h-11 items-center justify-center gap-1.5 border-b-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @xl:px-2',
              viewTab === tab
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            <Icon className="hidden size-4 @sm:block" />
            <span className="capitalize hidden @xl:inline">{label}</span>
            <span className="@xl:hidden">{shortLabel}</span>
          </button>
        ))}
      </div>

      {viewTab === 'jobs' && snapshot && (
        <section
          id="cron-view-panel-jobs"
          role="tabpanel"
          aria-labelledby="cron-view-tab-jobs"
          className="space-y-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 @4xl:max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <input
                type="search"
                aria-label="Search jobs"
                placeholder="Search jobs..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={cn(controlStyle, 'w-full pl-9')}
              />
            </div>
            <Button
              variant="outline"
              className="h-11 px-3 @3xl:hidden"
              aria-expanded={filtersOpen}
              aria-controls="cron-filters"
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              <SlidersHorizontal className="size-4" />
              Filter &amp; sort
              {(filterSource !== 'all' || filterStatus !== 'all') && (
                <span aria-label="Filters applied" className="size-2 rounded-full bg-primary" />
              )}
            </Button>
            <div
              id="cron-filters"
              className={cn(
                'w-full grid-cols-2 gap-2 @3xl:flex @3xl:w-auto',
                filtersOpen ? 'grid' : 'hidden'
              )}
            >
              <select
                aria-label="Source"
                value={filterSource}
                onChange={(e) => setFilterSource(e.target.value as FilterSource)}
                className={controlStyle}
              >
                <option value="all">All sources</option>
                <option value="user">User crons</option>
                <option value="system">System crons</option>
              </select>
              <select
                aria-label="Status"
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as FilterStatus)}
                className={controlStyle}
              >
                <option value="all">All status</option>
                <option value="active">Active only</option>
                <option value="disabled">Disabled only</option>
              </select>
              <div className="col-span-2 flex gap-2 @4xl:hidden">
                <select
                  aria-label="Sort jobs by"
                  value={sortField}
                  onChange={(e) => setSortField(e.target.value as SortField)}
                  className={cn(controlStyle, 'flex-1')}
                >
                  {Object.entries(sortLabels).map(([field, label]) => (
                    <option key={field} value={field}>
                      Sort by {label.toLowerCase()}
                    </option>
                  ))}
                </select>
                <Button
                  variant="outline"
                  aria-label={`Sort ${sortDir === 'asc' ? 'descending' : 'ascending'}`}
                  className="h-11 w-11 px-0"
                  onClick={() => toggleSort(sortField)}
                >
                  {sortDir === 'asc' ? (
                    <ArrowUp className="size-4" />
                  ) : (
                    <ArrowDown className="size-4" />
                  )}
                </Button>
              </div>
            </div>
            {hasFilters && (
              <div className="flex w-full items-center justify-between gap-2 text-xs @4xl:ml-auto @4xl:w-auto">
                <span role="status" className="text-muted-foreground">
                  {filteredJobs.length} of {snapshot.jobs.length} jobs
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-11 text-primary"
                  onClick={clearFilters}
                >
                  Clear filters
                </Button>
              </div>
            )}
          </div>
          {filteredJobs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm">
              <Clock className="mx-auto mb-3 size-6 text-muted-foreground" />
              <p className="font-semibold">
                {hasFilters ? 'No matching jobs' : 'No cron jobs yet'}
              </p>
              <p className="mt-1 text-muted-foreground">
                {hasFilters
                  ? 'Try a different search or clear the filters.'
                  : 'Select New Job to schedule your first command.'}
              </p>
            </div>
          ) : (
            <div className="@4xl:overflow-hidden @4xl:rounded-xl @4xl:border @4xl:border-border @4xl:bg-card @4xl:shadow-sm">
              <table
                aria-label="Cron jobs"
                className="grid w-full table-fixed gap-3 text-sm @2xl:grid-cols-2 @4xl:table"
              >
                <thead className="hidden bg-muted/50 text-left text-xs text-muted-foreground @4xl:table-header-group">
                  <tr>
                    <th className="w-12">
                      <span className="sr-only">Details</span>
                    </th>
                    <th>{sortButton('command')}</th>
                    <th className="w-22 font-medium">Status</th>
                    <th className="w-[18%]">{sortButton('expression')}</th>
                    <th className="w-32">
                      {sortButton('user')} / {sortButton('source')}
                    </th>
                    <th className="w-34">{sortButton('nextRun')}</th>
                    <th className="w-46 text-center font-medium">Actions</th>
                  </tr>
                </thead>

                {filteredJobs.map((job) => (
                  <CronJobRow
                    key={job.id}
                    job={job}
                    isExpanded={expandedJob === job.id}
                    onToggleExpand={toggleExpandedJob}
                    onToggle={openToggleModal}
                    onEdit={openEditModal}
                    onRun={openRunModal}
                    onDelete={openDeleteModal}
                    onCopy={copyExpression}
                    isCopied={copiedId === job.id}
                    pendingAction={pendingAction?.jobId === job.id ? pendingAction.action : null}
                    onShowOutput={showRunOutput}
                  />
                ))}
              </table>
            </div>
          )}
        </section>
      )}

      {/* System cron directories tab */}
      {viewTab === 'system' && <SystemDirsPanel systemDirs={snapshot?.systemDirs || []} />}

      {/* Execution logs tab */}
      {viewTab === 'logs' && <SystemLogsPanel recentLogs={snapshot?.recentLogs || []} />}

      {/* Global Manual Run History tab */}
      {viewTab === 'manual' && (
        <Card
          id="cron-view-panel-manual"
          role="tabpanel"
          aria-labelledby="cron-view-tab-manual"
          className="border-border/60"
        >
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Manual Execution History</CardTitle>
                <p className="text-sm text-muted-foreground">
                  Historical records of jobs triggered through this interface.
                </p>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <PastRunsPanel jobId="" onShowOutput={showRunOutput} />
          </CardContent>
        </Card>
      )}

      {/* Run Output modal */}
      {activeRun && (
        <RunOutputModal activeRun={activeRun} loading={loadingRunOutput} onClose={closeRunOutput} />
      )}

      {/* Create/Edit modal */}
      {modal && (
        <CronFormModal
          mode={modal.mode}
          initial={modal.job}
          onClose={() => setModal(null)}
          onSubmit={async (data) => {
            if (modal.mode === 'create') {
              await handleCreateSubmit(data);
            } else if (modal.job) {
              await handleEditSubmit(modal.job.id, data);
            }
          }}
        />
      )}

      {/* Confirmations */}
      {confirmRun && (
        <ConfirmationModal
          isOpen={true}
          onCancel={() => setConfirmRun(null)}
          onConfirm={() => runJobNow(confirmRun)}
          title="Confirm Execution"
          message={`Are you sure you want to run this cron job now?`}
          description={confirmRun.command}
          confirmLabel="Run Now"
          variant="info"
        />
      )}

      {confirmToggle && (
        <ConfirmationModal
          isOpen={true}
          onCancel={() => setConfirmToggle(null)}
          onConfirm={() => toggleJob(confirmToggle)}
          title={confirmToggle.enabled ? 'Disable Job' : 'Enable Job'}
          message={`Are you sure you want to ${confirmToggle.enabled ? 'disable' : 'enable'} this cron job?`}
          description={confirmToggle.command}
          confirmLabel={confirmToggle.enabled ? 'Disable' : 'Enable'}
          variant={confirmToggle.enabled ? 'warning' : 'info'}
        />
      )}

      {confirmDelete && (
        <ConfirmationModal
          isOpen={true}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => deleteJob(confirmDelete)}
          title="Delete Job"
          message="Are you sure you want to delete this cron job? This action cannot be undone."
          description={confirmDelete.command}
          confirmLabel="Delete"
          variant="danger"
        />
      )}
    </div>
  );
}
