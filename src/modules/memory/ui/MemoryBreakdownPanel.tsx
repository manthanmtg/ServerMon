'use client';

import { memo } from 'react';
import { AlertTriangle, RefreshCcw, Terminal } from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn, formatBytes } from '@/lib/utils';

export interface MemoryBreakdownRow {
  label: string;
  value: number | undefined;
  total: number | undefined;
  color: string;
}

export interface MemoryBreakdownPanelProps {
  hasDetails: boolean;
  breakdownRows: MemoryBreakdownRow[];
  swapTotal: number;
  swapUsed: number;
  isRefreshing: boolean;
  detailsLoadFailed: boolean;
  onRefresh: () => void;
}

export function computeBarPercent(value: number | undefined, total: number | undefined): number {
  const safeTotal = total ?? 0;
  if (safeTotal <= 0) return 0;
  const raw = ((value ?? 0) / safeTotal) * 100;
  return Math.min(100, Math.max(0, raw));
}

export const MemoryBreakdownPanel = memo(function MemoryBreakdownPanel({
  hasDetails,
  breakdownRows,
  swapTotal,
  swapUsed,
  isRefreshing,
  detailsLoadFailed,
  onRefresh,
}: MemoryBreakdownPanelProps) {
  const reduceMotion = useReducedMotion();

  return (
    <div className="p-6 rounded-3xl bg-card border border-border shadow-md">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h3 className="text-lg font-bold tracking-tight">Memory Breakdown</h3>
          <p className="text-xs text-muted-foreground font-medium">Internal allocation analysis</p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh memory breakdown"
          disabled={isRefreshing}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center p-2.5 rounded-xl bg-primary/5 text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
        >
          <RefreshCcw className={cn('w-4 h-4', isRefreshing && !reduceMotion && 'animate-spin')} />
        </button>
      </div>

      {!hasDetails ? (
        detailsLoadFailed ? (
          <div
            role="alert"
            className="flex gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 p-4"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-foreground">Unable to load memory details</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Retrying automatically. Use refresh to try again now.
              </p>
            </div>
          </div>
        ) : (
          <div role="status" className="py-12 text-center text-sm text-muted-foreground">
            Loading memory details…
          </div>
        )
      ) : (
        <>
          {detailsLoadFailed && (
            <p role="status" className="mb-4 flex items-center gap-1.5 text-xs text-warning">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              Showing the last memory reading while retrying.
            </p>
          )}
          <div className="space-y-4">
            {breakdownRows.map((item) => {
              const ratio = computeBarPercent(item.value, item.total);
              return (
                <div key={item.label} className="space-y-1.5">
                  <div className="flex justify-between text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    <span>{item.label}</span>
                    <span className="tabular-nums text-foreground">
                      {formatBytes(item.value ?? 0)}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-accent/30 overflow-hidden">
                    <motion.div
                      initial={reduceMotion ? false : { width: 0 }}
                      animate={{ width: `${ratio}%` }}
                      transition={{ duration: reduceMotion ? 0 : 1, ease: 'easeOut' }}
                      className={cn('h-full', item.color)}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-8 pt-6 border-t border-border/50">
            <h4 className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest mb-4">
              Swap Utilization
            </h4>
            {swapTotal > 0 ? (
              <div className="p-4 rounded-2xl bg-accent/20 border border-border/30">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-sm font-bold tracking-tight tabular-nums">
                    {((swapUsed / swapTotal) * 100).toFixed(1)}%{' Used'}
                  </div>
                  <div className="text-[11px] font-medium text-muted-foreground tabular-nums">
                    {formatBytes(swapUsed)} / {formatBytes(swapTotal)}
                  </div>
                </div>
                <div className="h-3 rounded-full bg-background overflow-hidden p-0.5 border border-border/50">
                  <motion.div
                    initial={reduceMotion ? false : { width: 0 }}
                    animate={{
                      width: `${computeBarPercent(swapUsed, swapTotal)}%`,
                    }}
                    transition={{ duration: reduceMotion ? 0 : 1.2, ease: 'easeOut' }}
                    className="h-full rounded-full bg-warning"
                  />
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-warning/5 border border-warning/10">
                <div className="flex gap-3">
                  <Terminal className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-warning">Swap is Disabled</p>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Swap space is 0B. This usually means swap is disabled on this system, which is
                      common in cloud instances and containerized environments to ensure predictable
                      performance.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
});
