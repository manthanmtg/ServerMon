'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { X, GitCommit, Terminal, Search, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { GitCommitInfo } from '@/modules/file-browser/lib/file-browser';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import { useToast } from '@/components/ui/toast';
import { GitCommitList } from './GitCommitList';
import { GitCommitDiffPanel } from './GitCommitDiffPanel';

interface Props {
  root: string;
  onClose: () => void;
}

const TIME_RANGES = [
  { label: '7 Days', value: '7 days ago' },
  { label: '30 Days', value: '30 days ago' },
  { label: '3 Months', value: '3 months ago' },
  { label: '6 Months', value: '6 months ago' },
  { label: 'All Time', value: 'all' },
];

const LIMIT_OPTIONS = [50, 100, 250, 500, 1000];
const COMMIT_DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatCommitDate(dateStr: string): string {
  try {
    if (!dateStr) return 'No date';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return 'Invalid Date';
    return COMMIT_DATE_FORMATTER.format(d);
  } catch {
    return 'Invalid Date';
  }
}

const interactivePillClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';
const FILE_BROWSER_REQUEST_TIMEOUT_MS = 8000;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isGitCommitInfo = (value: unknown): value is GitCommitInfo => {
  if (!isRecord(value)) return false;
  return (
    typeof value.hash === 'string' &&
    typeof value.author === 'string' &&
    typeof value.authorEmail === 'string' &&
    typeof value.date === 'string' &&
    typeof value.subject === 'string' &&
    typeof value.body === 'string'
  );
};

const readGitHistoryPayload = async (res: Response) => {
  const payload = await safeJson<Record<string, unknown>>(res);
  if (!res.ok) {
    if (isRecord(payload) && typeof payload.error === 'string') {
      throw new Error(payload.error);
    }
    throw new Error(`Failed to load git history (${res.status})`);
  }
  if (!isRecord(payload) || payload.success !== true || !Array.isArray(payload.result)) {
    throw new Error('Received unexpected git history payload');
  }
  if (!payload.result.every((entry) => isGitCommitInfo(entry))) {
    throw new Error('Git history payload has invalid commit records');
  }
  return payload.result as GitCommitInfo[];
};

const readGitDiffPayload = async (res: Response) => {
  const payload = await safeJson<Record<string, unknown>>(res);
  if (!res.ok) {
    if (isRecord(payload) && typeof payload.error === 'string') {
      throw new Error(payload.error);
    }
    throw new Error(`Failed to load diff (${res.status})`);
  }
  if (!isRecord(payload) || payload.success !== true || typeof payload.result !== 'string') {
    throw new Error('Received unexpected git diff payload');
  }
  return payload.result;
};

export default function GitHistoryModal({ root, onClose }: Props) {
  const [commits, setCommits] = useState<GitCommitInfo[]>([]);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const diffRequestIdRef = useRef(0);
  const [since, setSince] = useState('30 days ago');
  const [limit, setLimit] = useState(100);
  const [searchQuery, setSearchQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await resilientFetch('/api/modules/file-browser/git', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ root, action: 'log', limit, since }),
        timeout: FILE_BROWSER_REQUEST_TIMEOUT_MS,
      });
      const data = await readGitHistoryPayload(res);
      setCommits(data);
      setSelectedHash(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch commit history';
      setError(message);
      toast({
        title: 'Failed to load commit history',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [root, since, limit, toast]);

  const fetchDiff = useCallback(
    async (hash: string) => {
      const requestId = ++diffRequestIdRef.current;
      setLoadingDiff(true);
      setDiffError(null);
      try {
        const res = await resilientFetch('/api/modules/file-browser/git', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ root, action: 'diff', hash }),
          timeout: FILE_BROWSER_REQUEST_TIMEOUT_MS,
        });
        const result = await readGitDiffPayload(res);
        if (requestId !== diffRequestIdRef.current) return;
        setDiff(result);
      } catch (err) {
        if (requestId !== diffRequestIdRef.current) return;
        const message = err instanceof Error ? err.message : 'Failed to fetch commit diff';
        setDiffError(message);
        setDiff(null);
        toast({
          title: 'Failed to load commit diff',
          description: message,
          variant: 'destructive',
        });
      } finally {
        if (requestId === diffRequestIdRef.current) {
          setLoadingDiff(false);
        }
      }
    },
    [root, toast]
  );

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  useEffect(() => {
    if (selectedHash) {
      fetchDiff(selectedHash);
    } else {
      diffRequestIdRef.current += 1;
      setDiff(null);
      setDiffError(null);
      setLoadingDiff(false);
    }
    return () => {
      diffRequestIdRef.current += 1;
    };
  }, [selectedHash, fetchDiff]);

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast({ title: 'Copied', description: 'Commit hash copied to clipboard', variant: 'success' });
  };

  const normalizedSearchQuery = useMemo(() => searchQuery.trim().toLowerCase(), [searchQuery]);

  const filteredCommits = useMemo(() => {
    if (!normalizedSearchQuery) return commits;

    return commits.filter(
      (c) =>
        c.subject.toLowerCase().includes(normalizedSearchQuery) ||
        c.author.toLowerCase().includes(normalizedSearchQuery) ||
        c.hash.toLowerCase().includes(normalizedSearchQuery)
    );
  }, [commits, normalizedSearchQuery]);

  const selectedCommit = useMemo(
    () => commits.find((c) => c.hash === selectedHash),
    [commits, selectedHash]
  );

  const handleSelectCommit = useCallback((hash: string) => {
    setSelectedHash((prev) => (prev === hash ? null : hash));
  }, []);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-8 bg-black/40 backdrop-blur-sm animate-in fade-in duration-300">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-history-title"
        className="relative w-full max-w-6xl h-full max-h-[850px] flex flex-col bg-background border border-border rounded-3xl shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex flex-col border-b border-border bg-card/50 backdrop-blur-xl shrink-0">
          <div className="flex items-center justify-between px-6 py-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-primary/10 text-primary shadow-inner">
                <GitCommit className="w-6 h-6" />
              </div>
              <div>
                <h2
                  id="git-history-title"
                  className="text-lg font-bold text-foreground tracking-tight"
                >
                  Git Repository History
                </h2>
                <div className="flex items-center gap-2">
                  <Terminal className="w-3 h-3 text-muted-foreground" />
                  <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest truncate max-w-[400px]">
                    {root}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-4">
              {/* Limit Selector */}
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-wider">
                  Show:
                </span>
                <div className="flex items-center bg-muted/30 p-1 rounded-xl border border-border/50">
                  {LIMIT_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      aria-label={`Show ${opt} commits`}
                      aria-pressed={limit === opt}
                      onClick={() => setLimit(opt)}
                      className={cn(
                        'px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-all duration-200',
                        interactivePillClass,
                        limit === opt
                          ? 'bg-primary text-primary-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                      )}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-4 w-px bg-border/50" />

              {/* Time Range Selector */}
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-wider">
                  Range:
                </span>
                <div className="flex items-center bg-muted/30 p-1 rounded-xl border border-border/50">
                  {TIME_RANGES.map((range) => (
                    <button
                      key={range.value}
                      type="button"
                      aria-label={`Show commits from ${range.label}`}
                      aria-pressed={since === range.value}
                      onClick={() => setSince(range.value)}
                      className={cn(
                        'px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-all duration-200',
                        interactivePillClass,
                        since === range.value
                          ? 'bg-primary text-primary-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                      )}
                    >
                      {range.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-8 w-px bg-border/50 mx-1" />

              <Button
                variant="ghost"
                size="icon"
                className="rounded-xl h-10 w-10 text-muted-foreground hover:text-foreground hover:bg-destructive/10 hover:text-destructive transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                onClick={onClose}
                aria-label="Close git history"
              >
                <X className="w-5 h-5" />
              </Button>
            </div>
          </div>

          {/* Search Bar */}
          <div className="px-6 pb-4 flex items-center gap-3">
            <div className="relative flex-1 group">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
              <input
                type="search"
                aria-label="Search git commits"
                placeholder="Search by subject, author, or hash..."
                className="w-full bg-muted/20 border border-border/50 rounded-xl py-2 pl-10 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background focus:border-primary transition-all"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <div className="text-[10px] font-bold text-muted-foreground/60 flex items-center gap-1.5 px-3 py-2 bg-muted/10 rounded-lg">
              <Clock className="w-3 h-3" />
              Showing {filteredCommits.length} commits
            </div>
            {error ? (
              <div className="text-[10px] font-bold text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2">
                {error}
              </div>
            ) : null}
          </div>
        </div>

        {/* Content Area */}
        <div className="flex-1 flex min-h-0 divide-x divide-border overflow-hidden">
          <GitCommitList
            commits={filteredCommits}
            selectedHash={selectedHash}
            loading={loading}
            onSelectCommit={handleSelectCommit}
            formatDate={formatCommitDate}
          />

          {selectedHash && (
            <GitCommitDiffPanel
              selectedHash={selectedHash}
              selectedCommit={selectedCommit}
              diff={diff}
              diffError={diffError}
              loadingDiff={loadingDiff}
              copied={copied}
              onBack={() => setSelectedHash(null)}
              onCopyHash={copyToClipboard}
              onRetryDiff={fetchDiff}
              formatDate={formatCommitDate}
            />
          )}
        </div>
      </div>
    </div>
  );
}
