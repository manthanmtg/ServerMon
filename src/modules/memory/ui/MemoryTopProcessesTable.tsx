'use client';

import React from 'react';
import { List, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn, formatBytes } from '@/lib/utils';

export interface MemoryProcess {
  pid: number;
  name: string;
  user: string;
  mem: number;
  memRss: number;
  memVsz: number;
}

export interface MemoryTopProcessesTableProps {
  topProcs: MemoryProcess[];
  status: 'loading' | 'ready' | 'error';
  onKillProcess: (pid: number) => Promise<void>;
}

export const MemoryTopProcessesTable = React.memo(function MemoryTopProcessesTable({
  topProcs,
  status,
  onKillProcess,
}: MemoryTopProcessesTableProps) {
  return (
    <div className="p-4 sm:p-6 rounded-3xl bg-card border border-border shadow-md">
      <div className="flex items-center justify-between mb-4 sm:mb-8">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 shrink-0 rounded-xl bg-accent flex items-center justify-center text-accent-foreground">
            <List className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-lg font-bold tracking-tight">Top Memory Consumers</h3>
            <p className="text-xs text-muted-foreground font-medium">
              Sorted by RSS (Resident Set Size)
            </p>
          </div>
        </div>
      </div>

      {status === 'error' && topProcs.length > 0 && (
        <p role="status" className="mb-4 text-sm text-muted-foreground">
          Could not refresh processes. Showing the last available results.
        </p>
      )}
      <div className="md:overflow-x-auto md:-mx-6 md:px-6">
        <table
          aria-label="Top memory consumers"
          className="w-full text-left border-collapse max-md:block"
        >
          <thead className="max-md:sr-only">
            <tr className="border-b border-border/50">
              <th
                scope="col"
                className="pb-3 text-[11px] font-bold text-muted-foreground uppercase tracking-wider"
              >
                Process
              </th>
              <th
                scope="col"
                className="pb-3 text-[11px] font-bold text-muted-foreground uppercase tracking-wider"
              >
                Owner
              </th>
              <th
                scope="col"
                className="pb-3 text-[11px] font-bold text-muted-foreground uppercase tracking-wider text-right"
              >
                PID
              </th>
              <th
                scope="col"
                className="pb-3 text-[11px] font-bold text-muted-foreground uppercase tracking-wider text-center px-4"
              >
                Usage
              </th>
              <th
                scope="col"
                className="pb-3 text-[11px] font-bold text-muted-foreground uppercase tracking-wider text-right"
              >
                RSS
              </th>
              <th
                scope="col"
                className="pb-3 text-[11px] font-bold text-muted-foreground uppercase tracking-wider text-right"
              >
                VMS
              </th>
              <th
                scope="col"
                className="pb-3 text-[11px] font-bold text-muted-foreground uppercase tracking-wider text-right"
              >
                Action
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/30 max-md:block">
            <AnimatePresence mode="popLayout">
              {topProcs.map((proc) => (
                <motion.tr
                  key={proc.pid}
                  layout
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ duration: 0.2 }}
                  className="group hover:bg-accent/30 transition-colors max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-2.5 max-md:py-3.5 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                >
                  <td className="py-4 max-md:col-start-1 max-md:row-start-1">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 shrink-0 rounded-lg bg-primary/10 text-primary flex items-center justify-center text-[10px] font-bold">
                        {(proc.name[0] || '?').toUpperCase()}
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="text-sm font-bold truncate md:max-w-[200px]">
                          {proc.name || 'Unknown process'}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="py-4 max-md:col-start-1 max-md:row-start-3">
                    <span
                      aria-hidden="true"
                      className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground md:hidden"
                    >
                      Owner
                    </span>
                    <span className="inline-block max-w-full truncate px-2 py-0.5 rounded-md bg-accent/40 text-[10px] font-mono font-bold text-muted-foreground">
                      {proc.user || 'unknown'}
                    </span>
                  </td>
                  <td className="py-4 text-xs font-mono tabular-nums text-muted-foreground text-right max-md:col-start-2 max-md:row-start-3">
                    <span
                      aria-hidden="true"
                      className="mb-0.5 block text-[10px] font-sans font-bold uppercase tracking-wider text-muted-foreground md:hidden"
                    >
                      PID
                    </span>
                    {proc.pid}
                  </td>
                  <td className="py-4 md:px-4 md:min-w-[160px] max-md:col-span-full max-md:row-start-2">
                    <div className="space-y-1.5">
                      <div className="flex justify-between items-center text-[10px] font-bold px-0.5">
                        <span
                          aria-hidden="true"
                          className="uppercase tracking-wider text-muted-foreground md:hidden"
                        >
                          Memory Usage
                        </span>
                        <span
                          className={cn(
                            'tabular-nums',
                            proc.mem > 5 ? 'text-primary' : 'text-success'
                          )}
                        >
                          {proc.mem.toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-accent/20 overflow-hidden border border-border/10 p-[1px]">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${Math.min(Math.max(proc.mem * 2, 2), 100)}%` }}
                          className={cn(
                            'h-full rounded-full transition-all duration-700 min-w-[2px]',
                            proc.mem > 10 ? 'bg-primary' : 'bg-success'
                          )}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="py-4 text-xs font-bold tabular-nums text-right text-foreground max-md:col-start-1 max-md:row-start-4 max-md:text-left">
                    <span
                      aria-hidden="true"
                      className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground md:hidden"
                    >
                      RSS
                    </span>
                    {formatBytes(proc.memRss * 1024)}
                  </td>
                  <td className="py-4 text-xs tabular-nums text-muted-foreground text-right max-md:col-start-2 max-md:row-start-4">
                    <span
                      aria-hidden="true"
                      className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground md:hidden"
                    >
                      VMS
                    </span>
                    {formatBytes(proc.memVsz * 1024)}
                  </td>
                  <td className="py-4 text-right max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end">
                    <button
                      type="button"
                      onClick={() => onKillProcess(proc.pid)}
                      className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                      title="Terminate Process"
                      aria-label={`Terminate process ${proc.name || proc.pid}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </motion.tr>
              ))}
            </AnimatePresence>
            {topProcs.length === 0 && (
              <tr className="max-md:block">
                <td
                  colSpan={7}
                  className="py-12 text-center text-sm text-muted-foreground max-md:block"
                >
                  {status === 'loading'
                    ? 'Scanning system for memory consumers...'
                    : status === 'error'
                      ? 'Could not load memory consumers.'
                      : 'No memory consumers found.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
});
