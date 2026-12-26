'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  X,
  GitCommit,
  User,
  Calendar,
  Hash,
  LoaderCircle,
  ArrowLeft,
  Terminal,
  Search,
  Clock,
  Copy,
  Check,
  MessageSquare,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { GitCommitInfo } from '@/modules/file-browser/lib/file-browser';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import { useToast } from '@/components/ui/toast';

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

  const formatDate = (dateStr: string) => {
    try {
      if (!dateStr) return 'No date';
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return 'Invalid Date';
      return d.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return 'Invalid Date';
    }
  };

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

  const formattedDiff = useMemo(() => {
    if (!diff) return null;

    return diff.split('\n').map((line, i) => {
      let colorClass = 'text-foreground/70';
      if (line.startsWith('+') && !line.startsWith('+++'))
        colorClass = 'text-success bg-success/10';
      else if (line.startsWith('-') && !line.startsWith('---'))
        colorClass = 'text-destructive bg-destructive/10';
      else if (line.startsWith('@@')) colorClass = 'text-primary/70 bg-primary/5 font-bold';
      else if (
        line.startsWith('diff') ||
        line.startsWith('index') ||
        line.startsWith('---') ||
        line.startsWith('+++')
      )
        colorClass = 'text-muted-foreground font-semibold';

      return (
        <div
          key={i}
          className={cn(
            'px-4 py-0.5 font-mono text-[11px] whitespace-pre-wrap break-all',
            colorClass
          )}
        >
          {line}
        </div>
      );
    });
  }, [diff]);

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
                className="w-full bg-muted/20 border border-border/50 rounded-xl py-2 pl-10 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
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
          {/* Commit List */}
          <div
            className={cn(
              'flex flex-col min-h-0 transition-all duration-300 bg-muted/5',
              selectedHash ? 'hidden sm:flex sm:w-2/5' : 'w-full'
            )}
          >
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2 custom-scrollbar">
              {loading ? (
                <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
                  <LoaderCircle className="w-10 h-10 animate-spin text-primary" />
                  <span className="text-sm font-semibold tracking-wide">Retrieving history...</span>
                </div>
              ) : filteredCommits.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-3">
                  <Terminal className="w-12 h-12 opacity-10" />
                  <div className="text-center">
                    <p className="text-sm font-bold">No results found</p>
                    <p className="text-[11px] opacity-60">
                      Try adjusting your time range or search query
                    </p>
                  </div>
                </div>
              ) : (
                filteredCommits.map((c) => (
                  <motion.button
                    key={c.hash}
                    type="button"
                    aria-label={`View commit ${c.hash.slice(0, 7)}: ${c.subject}`}
                    aria-pressed={selectedHash === c.hash}
                    onClick={() => setSelectedHash(c.hash === selectedHash ? null : c.hash)}
                    whileHover={{ y: -2, scale: 1.01 }}
                    whileTap={{ scale: 0.99 }}
                    className={cn(
                      'group w-full text-left p-4 rounded-2xl transition-all duration-300 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                      selectedHash === c.hash
                        ? 'bg-primary/10 border-primary/30 shadow-lg shadow-primary/5'
                        : 'bg-card/40 border-border/30 hover:bg-accent/40 hover:border-primary/20'
                    )}
                    transition={{ type: 'spring', stiffness: 280, damping: 22 }}
                  >
                    <div className="flex items-start justify-between gap-3 mb-2.5">
                      <span
                        className={cn(
                          'text-[13px] font-bold transition-colors leading-relaxed',
                          selectedHash === c.hash
                            ? 'text-primary'
                            : 'text-foreground group-hover:text-primary/80'
                        )}
                      >
                        {c.subject}
                      </span>
                      <Badge
                        variant="outline"
                        className="h-6 px-2 font-mono text-[10px] shrink-0 border-border/50 bg-background/50 font-bold text-muted-foreground"
                      >
                        {c.hash.slice(0, 7)}
                      </Badge>
                    </div>

                    <div className="flex items-center gap-4 text-[11px] text-muted-foreground/80 font-semibold">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-5 h-5 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center text-[9px] text-primary shrink-0">
                          {c.author.charAt(0).toUpperCase()}
                        </div>
                        <span className="truncate">{c.author}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 ml-auto bg-muted/10 px-2 py-0.5 rounded-md">
                        <Calendar className="w-3 h-3" />
                        <span>{formatDate(c.date).split(',')[0]}</span>
                      </div>
                    </div>
                  </motion.button>
                ))
              )}
            </div>
          </div>

          {/* Diff View */}
          {selectedHash && (
            <div className="flex-1 min-w-0 flex flex-col min-h-0 bg-accent/5 animate-in slide-in-from-right-8 fade-in duration-500">
              {/* Commit Detailed Info Header */}
              <div className="px-6 py-5 border-b border-border bg-card/40 shrink-0 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-9 px-3 gap-2 -ml-2 text-muted-foreground hover:text-foreground hover:bg-accent rounded-xl"
                      onClick={() => setSelectedHash(null)}
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span className="text-[11px] font-bold uppercase tracking-widest">
                        Full List
                      </span>
                    </Button>
                    <div className="h-5 w-px bg-border/50 mx-1" />
                    <button
                      type="button"
                      aria-label={`Copy commit hash ${selectedHash}`}
                      className="flex min-w-0 items-center gap-2 group cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                      onClick={() => copyToClipboard(selectedHash)}
                    >
                      <Hash className="w-4 h-4 text-primary" />
                      <code className="min-w-0 truncate text-xs font-mono font-bold text-primary bg-primary/5 px-2 py-0.5 rounded-lg border border-primary/10 transition-all group-hover:bg-primary/10">
                        {selectedHash}
                      </code>
                      {copied ? (
                        <Check className="w-3.5 h-3.5 text-success" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-all" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="bg-muted/10 rounded-2xl p-4 border border-border/50">
                  <div className="flex items-start gap-4 mb-4">
                    <div className="p-3 rounded-xl bg-card border border-border/50 shadow-sm">
                      <MessageSquare className="w-5 h-5 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-sm font-bold text-foreground mb-1 leading-normal">
                        {selectedCommit?.subject}
                      </h3>
                      {selectedCommit?.body && (
                        <p className="text-xs text-muted-foreground leading-relaxed italic">
                          {selectedCommit.body}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="flex items-center gap-2.5 px-3 py-2 bg-background/50 rounded-xl border border-border/30">
                      <User className="w-4 h-4 text-primary/70" />
                      <div className="min-w-0">
                        <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-wider">
                          Author
                        </p>
                        <p className="text-[11px] font-bold text-foreground truncate">
                          {selectedCommit?.author}{' '}
                          <span className="opacity-40 italic font-normal">
                            &lt;{selectedCommit?.authorEmail}&gt;
                          </span>
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 px-3 py-2 bg-background/50 rounded-xl border border-border/30">
                      <Calendar className="w-4 h-4 text-primary/70" />
                      <div className="min-w-0">
                        <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-wider">
                          Committed On
                        </p>
                        <p className="text-[11px] font-bold text-foreground truncate">
                          {selectedCommit ? formatDate(selectedCommit.date) : 'Loading...'}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto py-6 custom-scrollbar bg-card/10">
                {loadingDiff ? (
                  <div
                    role="status"
                    className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground"
                  >
                    <LoaderCircle className="w-10 h-10 animate-spin text-primary opacity-50" />
                    <span className="text-xs font-bold tracking-widest uppercase opacity-70">
                      Synthesizing Diff...
                    </span>
                  </div>
                ) : diffError ? (
                  <div
                    role="alert"
                    className="flex flex-col items-center justify-center h-full px-6 text-center gap-3"
                  >
                    <div className="p-3 rounded-2xl bg-destructive/10 text-destructive border border-destructive/20">
                      <AlertCircle className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <div className="space-y-1 max-w-md">
                      <p className="text-sm font-bold text-foreground">
                        Failed to load commit diff
                      </p>
                      <p className="text-xs text-muted-foreground">{diffError}</p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-[44px] px-4 gap-2 rounded-xl"
                      onClick={() => fetchDiff(selectedHash)}
                    >
                      <RotateCcw className="w-4 h-4" aria-hidden="true" />
                      Retry
                    </Button>
                  </div>
                ) : diff !== null && diff.trim().length > 0 ? (
                  <div className="px-6">
                    <div className="bg-card/50 border border-border rounded-2xl overflow-hidden shadow-sm">
                      <div className="px-4 py-2 bg-muted/30 border-b border-border flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                          Changes Overview
                        </span>
                        <div className="flex gap-4">
                          <div className="flex items-center gap-1">
                            <div className="w-2 h-2 rounded-full bg-success" />
                            <span className="text-[9px] font-bold text-success/80">Added</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <div className="w-2 h-2 rounded-full bg-destructive" />
                            <span className="text-[9px] font-bold text-destructive/80">
                              Removed
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="py-2">{formattedDiff}</div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
                    <span className="text-xs font-semibold uppercase tracking-widest opacity-60">
                      {diff !== null
                        ? 'No file changes in this commit'
                        : 'Select a commit to view diff'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
