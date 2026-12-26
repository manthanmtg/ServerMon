'use client';

import React, { useMemo } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  Copy,
  Hash,
  LoaderCircle,
  MessageSquare,
  RotateCcw,
  User,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { GitCommitInfo } from '@/modules/file-browser/lib/file-browser';

export interface GitCommitDiffPanelProps {
  selectedHash: string;
  selectedCommit: GitCommitInfo | undefined;
  diff: string | null;
  diffError: string | null;
  loadingDiff: boolean;
  copied: boolean;
  onBack: () => void;
  onCopyHash: (hash: string) => void;
  onRetryDiff: (hash: string) => void;
  formatDate: (dateStr: string) => string;
}

export function GitCommitDiffPanel({
  selectedHash,
  selectedCommit,
  diff,
  diffError,
  loadingDiff,
  copied,
  onBack,
  onCopyHash,
  onRetryDiff,
  formatDate,
}: GitCommitDiffPanelProps) {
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
    <div className="flex-1 min-w-0 flex flex-col min-h-0 bg-accent/5 animate-in slide-in-from-right-8 fade-in duration-500">
      {/* Commit Detailed Info Header */}
      <div className="px-6 py-5 border-b border-border bg-card/40 shrink-0 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              className="h-9 px-3 gap-2 -ml-2 text-muted-foreground hover:text-foreground hover:bg-accent rounded-xl"
              onClick={onBack}
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="text-[11px] font-bold uppercase tracking-widest">Full List</span>
            </Button>
            <div className="h-5 w-px bg-border/50 mx-1" />
            <button
              type="button"
              aria-label={`Copy commit hash ${selectedHash}`}
              className="flex min-w-0 items-center gap-2 group cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              onClick={() => onCopyHash(selectedHash)}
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
              <p className="text-sm font-bold text-foreground">Failed to load commit diff</p>
              <p className="text-xs text-muted-foreground">{diffError}</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] px-4 gap-2 rounded-xl"
              onClick={() => onRetryDiff(selectedHash)}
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
                    <span className="text-[9px] font-bold text-destructive/80">Removed</span>
                  </div>
                </div>
              </div>
              <div className="py-2">{formattedDiff}</div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
            <span className="text-xs font-semibold uppercase tracking-widest opacity-60">
              {diff !== null ? 'No file changes in this commit' : 'Select a commit to view diff'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
