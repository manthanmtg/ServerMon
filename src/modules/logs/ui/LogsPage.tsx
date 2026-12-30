'use client';

import React, { memo, useEffect, useMemo, useState } from 'react';
import { Info, AlertTriangle, XCircle, Clock, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';

interface LogEntry {
  _id: string;
  moduleId: string;
  event: string;
  metadata: Record<string, unknown>;
  severity: 'info' | 'warn' | 'error';
  timestamp: string;
}

type FilterType = 'all' | 'info' | 'warn' | 'error';

type SearchableLogEntry = LogEntry & {
  eventLower: string;
  moduleLower: string;
  metadataJson: string;
  displayTime: string;
  displayTimeWithSeconds: string;
};

const FILTER_OPTIONS: { label: string; value: FilterType }[] = [
  { label: 'All', value: 'all' },
  { label: 'Info', value: 'info' },
  { label: 'Warn', value: 'warn' },
  { label: 'Error', value: 'error' },
];

const severityConfig = {
  info: { icon: Info, variant: 'default' as const, label: 'Info', color: 'text-primary' },
  warn: {
    icon: AlertTriangle,
    variant: 'warning' as const,
    label: 'Warning',
    color: 'text-warning',
  },
  error: {
    icon: XCircle,
    variant: 'destructive' as const,
    label: 'Error',
    color: 'text-destructive',
  },
};

const LOG_TIME_FORMATTER = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' });
const LOG_TIME_WITH_SECONDS_FORMATTER = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export function buildSearchableLogEntries(logs: LogEntry[]): SearchableLogEntry[] {
  return logs.map((log) => {
    const timestampDate = new Date(log.timestamp);
    const invalidDate = Number.isNaN(timestampDate.getTime());
    return {
      ...log,
      eventLower: log.event.toLowerCase(),
      moduleLower: log.moduleId.toLowerCase(),
      metadataJson: JSON.stringify(log.metadata),
      displayTime: invalidDate
        ? timestampDate.toLocaleTimeString()
        : LOG_TIME_FORMATTER.format(timestampDate),
      displayTimeWithSeconds: invalidDate
        ? timestampDate.toLocaleTimeString()
        : LOG_TIME_WITH_SECONDS_FORMATTER.format(timestampDate),
    };
  });
}

export function getFilteredLogs(
  logs: SearchableLogEntry[],
  filter: FilterType,
  search: string
): SearchableLogEntry[] {
  const normalizedSearch = search.trim().toLowerCase();

  return logs.filter((log) => {
    if (filter !== 'all' && log.severity !== filter) return false;
    if (
      normalizedSearch &&
      !log.eventLower.includes(normalizedSearch) &&
      !log.moduleLower.includes(normalizedSearch)
    )
      return false;
    return true;
  });
}

const MobileLogCard = memo(function MobileLogCard({ log }: { log: SearchableLogEntry }) {
  const config = severityConfig[log.severity] || severityConfig.info;
  const Icon = config.icon;
  return (
    <div className="p-3 border-b border-border last:border-0">
      <div className="flex items-start gap-3">
        <Icon className={cn('w-4 h-4 mt-0.5 shrink-0', config.color)} />
        <div className="flex-1 min-w-0">
          <p className="text-sm text-foreground">{log.event}</p>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-xs text-muted-foreground capitalize">{log.moduleId}</span>
            <span className="text-muted-foreground/30">·</span>
            <span className="text-xs text-muted-foreground">{log.displayTime}</span>
          </div>
        </div>
      </div>
    </div>
  );
});

const LogTableRow = memo(function LogTableRow({ log }: { log: SearchableLogEntry }) {
  const config = severityConfig[log.severity] || severityConfig.info;
  return (
    <tr className="border-b border-border last:border-0 hover:bg-accent/50 transition-colors">
      <td className="px-4 py-3">
        <Badge variant={config.variant}>{config.label}</Badge>
      </td>
      <td className="px-4 py-3">
        <span className="text-sm text-muted-foreground capitalize">{log.moduleId}</span>
      </td>
      <td className="px-4 py-3">
        <span className="text-sm text-foreground">{log.event}</span>
      </td>
      <td className="px-4 py-3 hidden lg:table-cell">
        <span className="text-xs font-mono text-muted-foreground truncate block max-w-[200px]">
          {log.metadataJson}
        </span>
      </td>
      <td className="px-4 py-3 text-right">
        <span className="text-xs text-muted-foreground flex items-center justify-end gap-1 whitespace-nowrap">
          <Clock className="w-3 h-3" />
          {log.displayTimeWithSeconds}
        </span>
      </td>
    </tr>
  );
});

export default function LogsPage() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filter, setFilter] = useState<FilterType>('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const fetchLogs = async () => {
      try {
        const res = await fetch('/api/analytics/recent?limit=100', {
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) throw new Error(`Failed to load logs: ${res.status}`);
        const data = await res.json();
        setLogs(data.events || []);
        setLoadFailed(false);
      } catch {
        setLoadFailed(true);
      } finally {
        setLoading(false);
      }
    };

    fetchLogs();
    const interval = setInterval(fetchLogs, 15000);
    return () => clearInterval(interval);
  }, []);

  const searchableLogs = useMemo(() => buildSearchableLogEntries(logs), [logs]);

  const filtered = useMemo(
    () => getFilteredLogs(searchableLogs, filter, search),
    [filter, searchableLogs, search]
  );

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            aria-label="Search logs"
            placeholder="Search logs..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full h-10 sm:h-9 pl-9 pr-3 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 focus:border-ring transition-colors"
          />
        </div>
        <div
          className="flex items-center gap-1 bg-secondary p-1 rounded-lg overflow-x-auto"
          aria-label="Log severity filter"
        >
          {FILTER_OPTIONS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={cn(
                'px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[44px]',
                filter === f.value
                  ? 'bg-background text-foreground shadow-sm inset-ring-2 inset-ring-primary/70'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Spinner size="lg" />
          </div>
        ) : loadFailed && logs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-destructive/10">
              <AlertTriangle className="h-5 w-5 text-destructive" />
            </div>
            <p className="text-sm font-medium text-foreground">Unable to load logs</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Recent audit events could not be fetched. The page will keep retrying.
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">
            {search || filter !== 'all' ? 'No matching logs found' : 'No log entries yet'}
          </div>
        ) : (
          <>
            {/* Mobile card layout */}
            <div className="sm:hidden">
              {filtered.map((log) => (
                <MobileLogCard key={log._id} log={log} />
              ))}
            </div>

            {/* Desktop table layout */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left min-w-[600px]">
                <thead>
                  <tr className="border-b border-border bg-secondary/50">
                    <th className="px-4 py-3 text-xs font-medium text-muted-foreground">Level</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted-foreground">Module</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted-foreground">Event</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted-foreground hidden lg:table-cell">
                      Metadata
                    </th>
                    <th className="px-4 py-3 text-xs font-medium text-muted-foreground text-right">
                      Time
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((log) => (
                    <LogTableRow key={log._id} log={log} />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="px-4 py-3 border-t border-border bg-secondary/30 flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            {filtered.length} {filtered.length === 1 ? 'event' : 'events'}
          </span>
          <span className="text-xs text-muted-foreground">Refreshes every 15s</span>
        </div>
      </div>
    </div>
  );
}
