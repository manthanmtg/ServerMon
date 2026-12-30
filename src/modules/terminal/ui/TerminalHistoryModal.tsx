'use client';

import React, { useEffect, useState } from 'react';
import { X, Clock, User, Terminal, AlertCircle, History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import { resilientFetch } from '@/lib/fetch-utils';

interface HistoryRecord {
  _id: string;
  sessionId: string;
  label: string;
  createdBy: string;
  createdAt: string;
  closedAt?: string;
  closedBy?: string;
  exitCode?: number;
  signal?: string;
  durationMinutes?: number;
  pid?: number;
}

interface TerminalHistoryModalProps {
  onClose: () => void;
}

export default function TerminalHistoryModal({ onClose }: TerminalHistoryModalProps) {
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchHistory = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await resilientFetch('/api/terminal/history');
      const data = await res.json();
      if (data.history) {
        setHistory(data.history);
      } else {
        setError(data.error || 'Failed to fetch history');
      }
    } catch (_err) {
      setError('Failed to fetch terminal history');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const getClosedByDisplay = (record: HistoryRecord) => {
    if (!record.closedAt) return '-';
    if (record.closedBy === 'timeout-autokill') {
      return (
        <Badge
          variant="outline"
          className="text-[10px] text-warning border-warning/20 bg-warning/5"
        >
          Timeout
        </Badge>
      );
    }
    if (record.closedBy === 'server-restart') {
      return (
        <Badge
          variant="outline"
          className="text-[10px] text-muted-foreground border-border bg-secondary/30"
        >
          Restart
        </Badge>
      );
    }
    if (record.closedBy === 'process-exit') {
      return record.exitCode === 0 ? (
        <Badge
          variant="outline"
          className="text-[10px] text-success border-success/20 bg-success/5"
        >
          Exit 0
        </Badge>
      ) : (
        <Badge
          variant="outline"
          className="text-[10px] text-destructive border-destructive/20 bg-destructive/5"
        >
          Exit {record.exitCode || record.signal}
        </Badge>
      );
    }
    if (record.closedBy?.startsWith('user:')) {
      return (
        <div className="flex items-center gap-1 text-[11px]">
          <User className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
          <span>{record.closedBy.split(':')[1]}</span>
        </div>
      );
    }
    return record.closedBy || 'Unknown';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 max-sm:p-0">
      <div
        className="absolute inset-0 bg-background/80 backdrop-blur-sm animate-fade-in"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="terminal-history-title"
        aria-describedby="terminal-history-description"
        className="relative w-full max-w-4xl max-h-[85vh] max-sm:h-dvh max-sm:max-h-dvh flex flex-col rounded-2xl max-sm:rounded-none border border-border max-sm:border-0 bg-card shadow-2xl animate-slide-up overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 p-4 max-sm:pt-[max(1rem,env(safe-area-inset-top))] border-b border-border bg-secondary/30">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-primary/10 shrink-0">
              <History className="w-5 h-5 text-primary" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="terminal-history-title"
                className="text-base font-semibold text-foreground leading-none"
              >
                Session History
              </h2>
              <p id="terminal-history-description" className="text-xs text-muted-foreground mt-1">
                Review metadata of historical terminal sessions
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close session history"
            className="rounded-full shrink-0 min-h-[44px] min-w-[44px] sm:h-8 sm:w-8"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto md:overflow-auto p-0">
          {loading ? (
            <div
              role="status"
              aria-live="polite"
              className="h-64 flex flex-col items-center justify-center gap-3"
            >
              <span aria-hidden="true">
                <Spinner size="lg" />
              </span>
              <p className="text-sm text-muted-foreground animate-pulse">Loading sessions...</p>
            </div>
          ) : error ? (
            <div
              role="alert"
              className="h-64 flex flex-col items-center justify-center gap-2 p-6 text-center"
            >
              <AlertCircle className="w-10 h-10 text-destructive/50" aria-hidden="true" />
              <p className="text-sm text-foreground font-medium">{error}</p>
              <Button variant="outline" size="sm" onClick={fetchHistory} className="mt-2">
                Try Again
              </Button>
            </div>
          ) : history.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <div className="w-12 h-12 rounded-full bg-secondary flex items-center justify-center mb-2">
                <Terminal className="w-6 h-6 text-muted-foreground" aria-hidden="true" />
              </div>
              <p className="text-sm text-foreground font-medium">No history yet</p>
              <p className="text-xs text-muted-foreground">
                Historical sessions will appear here once they are closed
              </p>
            </div>
          ) : (
            <table
              aria-label="Terminal session history"
              className="w-full text-left border-collapse max-md:block"
            >
              <thead className="sticky top-0 z-10 bg-card border-b border-border max-md:sr-only">
                <tr className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Terminal Name
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Created By
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-center">
                    PID
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Started At
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Duration
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Closed By
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50 max-md:block">
                {history.map((record) => (
                  <tr
                    key={record._id}
                    className="text-xs transition-colors hover:bg-secondary/20 max-md:grid max-md:grid-cols-2 max-md:items-start max-md:gap-x-3 max-md:gap-y-2.5 max-md:p-3.5 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                  >
                    <td className="px-4 py-3.5 max-md:col-start-1 max-md:row-start-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          aria-hidden="true"
                          className={cn(
                            'w-1.5 h-1.5 rounded-full shrink-0',
                            record.closedAt ? 'bg-muted-foreground/30' : 'bg-success animate-pulse'
                          )}
                        />
                        <span className="font-medium text-foreground max-md:text-sm max-md:break-words md:truncate md:max-w-[140px]">
                          {record.label}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 max-md:col-start-1 max-md:row-start-2">
                      <span
                        aria-hidden="true"
                        className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                      >
                        Created by
                      </span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="w-5 h-5 rounded-full bg-primary/10 flex items-center justify-center text-[10px] font-bold text-primary shrink-0">
                          {record.createdBy.charAt(0).toUpperCase()}
                        </div>
                        <span className="text-muted-foreground max-md:break-all md:truncate">
                          {record.createdBy}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-center font-mono text-[10px] text-muted-foreground/70 max-md:col-start-2 max-md:row-start-3 max-md:text-right">
                      <span
                        aria-hidden="true"
                        className="mb-0.5 block font-sans text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                      >
                        PID
                      </span>
                      {record.pid || '-'}
                    </td>
                    <td className="px-4 py-3.5 text-muted-foreground md:whitespace-nowrap font-mono tabular-nums max-md:col-start-1 max-md:row-start-3">
                      <span
                        aria-hidden="true"
                        className="mb-0.5 block font-sans text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                      >
                        Started
                      </span>
                      {formatDate(record.createdAt)}
                    </td>
                    <td className="px-4 py-3.5 max-md:col-start-2 max-md:row-start-2 max-md:text-right">
                      <span
                        aria-hidden="true"
                        className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                      >
                        Duration
                      </span>
                      {record.closedAt ? (
                        <div className="flex items-center gap-1.5 text-muted-foreground max-md:justify-end">
                          <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{record.durationMinutes ?? 0}m</span>
                        </div>
                      ) : (
                        <Badge variant="success" className="text-[9px] h-4 px-1 leading-none">
                          Active
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3.5 md:min-w-[120px] max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end max-md:text-right">
                      {getClosedByDisplay(record)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="p-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-border bg-secondary/10 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-success" />
              <span>Active Session</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-muted-foreground/30" />
              <span>Closed Session</span>
            </div>
          </div>
          <span>Showing last 50 sessions</span>
        </div>
      </div>
    </div>
  );
}
