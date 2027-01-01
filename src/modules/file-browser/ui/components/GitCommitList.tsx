'use client';

import React, { memo } from 'react';
import { Calendar, LoaderCircle, Terminal } from 'lucide-react';
import { motion } from 'framer-motion';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { GitCommitInfo } from '@/modules/file-browser/lib/file-browser';

export interface GitCommitListProps {
  commits: GitCommitInfo[];
  selectedHash: string | null;
  loading: boolean;
  onSelectCommit: (hash: string) => void;
  formatDate: (dateStr: string) => string;
}

export const GitCommitList = memo(function GitCommitList({
  commits,
  selectedHash,
  loading,
  onSelectCommit,
  formatDate,
}: GitCommitListProps) {
  return (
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
        ) : commits.length === 0 ? (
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
          commits.map((c) => (
            <motion.button
              key={c.hash}
              type="button"
              aria-label={`View commit ${c.hash.slice(0, 7)}: ${c.subject}`}
              aria-pressed={selectedHash === c.hash}
              onClick={() => onSelectCommit(c.hash)}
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
  );
});
