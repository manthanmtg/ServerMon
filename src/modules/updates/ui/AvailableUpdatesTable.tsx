'use client';

import { ArrowRight, Box, Boxes, Cpu, Loader2, ShieldCheck, Zap } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { PackageUpdate } from '../types';

export interface AvailableUpdatesTableProps {
  updates: PackageUpdate[];
  actionLabel?: string;
  hasOtherManagers: boolean;
  disabled: boolean;
  isRunning: boolean;
  onUpdateAll: () => void;
}

export function AvailableUpdatesTable({
  updates,
  actionLabel,
  hasOtherManagers,
  disabled,
  isRunning,
  onUpdateAll,
}: AvailableUpdatesTableProps) {
  return (
    <Card className="lg:col-span-2 bg-card/20 backdrop-blur-xl border border-white/5 flex flex-col lg:h-[600px] overflow-hidden shadow-2xl">
      <CardHeader className="flex-row! items-center justify-between max-lg:p-3 lg:px-6 lg:py-5 border-b border-border/50 bg-white/5">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Boxes className="hidden sm:block w-5 h-5 text-primary" />
            <CardTitle className="text-base lg:text-xl font-bold tracking-tight">
              Available Updates
            </CardTitle>
          </div>
          <CardDescription className="text-xs">
            {hasOtherManagers ? 'Install non-APT packages separately.' : 'System package updates'}
          </CardDescription>
        </div>
        <div className="flex items-center gap-3">
          <Badge variant="outline" className="shrink-0 whitespace-nowrap font-bold">
            {updates.length} Total
          </Badge>
          {actionLabel && (
            <Button
              size="sm"
              className="max-lg:hidden h-9 gap-2 bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg shadow-primary/20 transition-all active:scale-95"
              onClick={onUpdateAll}
              disabled={isRunning || disabled}
            >
              {isRunning ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Zap className="w-4 h-4" />
              )}
              {isRunning ? 'Updating...' : actionLabel}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="max-lg:px-0 max-lg:pb-0 lg:p-0 flex-1 lg:overflow-auto bg-black/5">
        <table
          aria-label="Available updates"
          className="max-lg:block w-full text-left border-collapse"
        >
          <thead className="max-lg:sr-only lg:sticky top-0 bg-background/40 backdrop-blur-2xl border-b border-border/50 z-10">
            <tr>
              <th className="px-6 py-4 text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground/60">
                Package Info
              </th>
              <th className="px-6 py-4 text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground/60 text-center">
                Version Journey
              </th>
              <th className="hidden lg:table-cell px-6 py-4 text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground/60">
                System
              </th>
              <th className="px-6 py-4 text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground/60 text-right">
                Severity
              </th>
            </tr>
          </thead>
          <tbody className="max-lg:block divide-y divide-border/20">
            {updates.map((update, i) => (
              <tr
                key={i}
                className="group hover:bg-primary/[0.03] transition-all duration-300 max-lg:grid max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:gap-2 max-lg:p-3 wrap-anywhere max-lg:[&>td]:p-0"
              >
                <td className="px-6 py-4">
                  <div className="flex items-center gap-3">
                    <div className="hidden lg:block p-2.5 bg-muted/30 rounded-xl group-hover:bg-primary/10 group-hover:scale-110 transition-all duration-300">
                      {update.manager === 'apt' ? (
                        <Cpu className="w-4 h-4 text-muted-foreground group-hover:text-primary" />
                      ) : (
                        <Box className="w-4 h-4 text-muted-foreground group-hover:text-primary" />
                      )}
                    </div>
                    <div className="flex flex-col">
                      <span className="font-bold text-sm text-foreground group-hover:text-primary transition-colors">
                        {update.name}
                      </span>
                      <span className="text-[10px] text-muted-foreground/70 uppercase tracking-widest font-medium">
                        {update.manager !== update.repository && (
                          <span className="lg:hidden">{update.manager} · </span>
                        )}
                        {update.repository}
                      </span>
                    </div>
                  </div>
                </td>
                <td className="px-6 py-4 max-lg:col-span-full max-lg:row-start-2">
                  <div className="grid grid-cols-[1fr_auto_1fr] lg:flex items-center justify-center gap-2 lg:gap-6">
                    <div className="flex flex-col items-center gap-1">
                      <span className="text-[9px] font-black text-muted-foreground uppercase tracking-tighter">
                        From
                      </span>
                      <code className="text-[11px] px-2 py-0.5 bg-muted/30 rounded text-muted-foreground font-mono">
                        {update.currentVersion}
                      </code>
                    </div>
                    <div className="relative flex items-center justify-center">
                      <div className="absolute inset-0 bg-primary/20 blur-lg rounded-full animate-pulse group-hover:bg-primary/40 transition-all" />
                      <ArrowRight className="w-4 h-4 text-primary relative z-10 group-hover:translate-x-1 transition-transform" />
                    </div>
                    <div className="flex flex-col items-center gap-1">
                      <span className="text-[9px] font-black text-success uppercase tracking-tighter">
                        To
                      </span>
                      <code className="text-[11px] px-2 py-0.5 bg-success/10 rounded border border-success/20 text-success font-mono font-bold">
                        {update.newVersion}
                      </code>
                    </div>
                  </div>
                </td>
                <td className="hidden lg:table-cell px-6 py-4">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant="outline"
                      className="text-[10px] uppercase font-bold tracking-tighter bg-muted/20 border-border/50 py-0 h-5"
                    >
                      {update.manager}
                    </Badge>
                  </div>
                </td>
                <td className="px-6 py-4 text-right max-lg:col-start-2 max-lg:row-start-1">
                  <Badge
                    variant={
                      update.severity === 'critical' || update.severity === 'high'
                        ? 'destructive'
                        : update.severity === 'medium'
                          ? 'warning'
                          : 'outline'
                    }
                    className="text-[10px] font-bold uppercase"
                  >
                    {update.severity}
                  </Badge>
                </td>
              </tr>
            ))}
            {updates.length === 0 && (
              <tr>
                <td colSpan={4} className="px-6 py-8 lg:py-24 text-center">
                  <div className="flex flex-col items-center gap-4 animate-in zoom-in duration-500">
                    <div className="p-4 bg-success/10 rounded-full shadow-inner">
                      <ShieldCheck className="w-12 h-12 text-success" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-xl font-bold bg-gradient-to-br from-foreground to-muted-foreground bg-clip-text text-transparent">
                        No updates found
                      </h3>
                      <p className="text-sm text-muted-foreground">
                        No package updates were reported at the last check.
                      </p>
                    </div>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
