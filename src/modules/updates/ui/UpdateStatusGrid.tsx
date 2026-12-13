'use client';

import { AlertTriangle, CheckCircle2, Info, RotateCcw, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { UpdateSnapshot } from '../types';

export interface UpdateStatusGridProps {
  counts: UpdateSnapshot['counts'];
  pendingRestart?: boolean;
  restartRequiredBy?: string[];
}

export function UpdateStatusGrid({
  counts,
  pendingRestart,
  restartRequiredBy,
}: UpdateStatusGridProps) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 lg:gap-4">
      <Card className="bg-card/50 backdrop-blur-sm border-border/50 overflow-hidden relative group transition-all hover:shadow-lg hover:shadow-destructive/5 hover:border-destructive/20">
        <CardContent className="max-lg:px-2 max-lg:py-2 lg:p-6">
          <div className="flex items-center justify-between">
            <div className="max-lg:flex max-lg:w-full max-lg:items-center max-lg:justify-between max-lg:gap-1 lg:space-y-1">
              <p className="text-xs lg:text-sm font-medium text-muted-foreground">
                Security Updates
              </p>
              <p className="text-lg lg:text-3xl font-bold tracking-tight text-destructive">
                {counts.security}
              </p>
            </div>
            <div className="hidden lg:block p-3 bg-destructive/10 rounded-2xl group-hover:scale-110 transition-transform">
              <ShieldAlert className="w-6 h-6 text-destructive" />
            </div>
          </div>
          <div className="mt-4 hidden lg:flex items-center gap-2">
            <Badge
              variant="outline"
              className="border-destructive/20 text-destructive text-[10px] uppercase font-bold tracking-widest px-2 py-0.5"
            >
              High Priority
            </Badge>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-card/50 backdrop-blur-sm border-border/50 overflow-hidden relative group transition-all hover:shadow-lg hover:shadow-primary/5 hover:border-primary/20">
        <CardContent className="max-lg:px-2 max-lg:py-2 lg:p-6">
          <div className="flex items-center justify-between">
            <div className="max-lg:flex max-lg:w-full max-lg:items-center max-lg:justify-between max-lg:gap-1 lg:space-y-1">
              <p className="text-xs lg:text-sm font-medium text-muted-foreground">
                Regular Updates
              </p>
              <p className="text-lg lg:text-3xl font-bold tracking-tight text-primary">
                {counts.regular}
              </p>
            </div>
            <div className="hidden lg:block p-3 bg-primary/10 rounded-2xl group-hover:scale-110 transition-transform">
              <RotateCcw className="w-6 h-6 text-primary" />
            </div>
          </div>
          <div className="mt-4 hidden lg:flex items-center gap-2">
            <Badge
              variant="outline"
              className="border-primary/20 text-primary text-[10px] uppercase font-bold tracking-widest px-2 py-0.5"
            >
              Pending
            </Badge>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-card/50 backdrop-blur-sm border-border/50 overflow-hidden relative group transition-all hover:shadow-lg hover:shadow-accent/5 hover:border-accent/20">
        <CardContent className="max-lg:px-2 max-lg:py-2 lg:p-6">
          <div className="flex items-center justify-between">
            <div className="max-lg:flex max-lg:w-full max-lg:items-center max-lg:justify-between max-lg:gap-1 lg:space-y-1">
              <p className="text-xs lg:text-sm font-medium text-muted-foreground">
                Language Updates
              </p>
              <p className="text-lg lg:text-3xl font-bold tracking-tight text-foreground">
                {counts.language}
              </p>
            </div>
            <div className="hidden lg:block p-3 bg-accent/10 rounded-2xl group-hover:scale-110 transition-transform">
              <Info className="w-6 h-6 text-foreground" />
            </div>
          </div>
          <p className="hidden lg:block mt-4 text-xs text-muted-foreground">NPM, PIP, etc.</p>
        </CardContent>
      </Card>

      <Card
        className={cn(
          'bg-card/50 backdrop-blur-sm border-border/50 overflow-hidden relative group transition-all hover:shadow-lg',
          pendingRestart
            ? 'hover:shadow-warning/5 hover:border-warning/20'
            : 'hover:shadow-success/5 hover:border-success/20'
        )}
      >
        <CardContent className="max-lg:px-2 max-lg:py-2 lg:p-6">
          <div className="flex items-center justify-between">
            <div className="max-lg:flex max-lg:w-full max-lg:items-center max-lg:justify-between max-lg:gap-1 lg:space-y-1">
              <p className="text-xs lg:text-sm font-medium text-muted-foreground">
                Reboot Required
              </p>
              <p
                className={cn(
                  'text-lg lg:text-3xl font-bold tracking-tight',
                  pendingRestart ? 'text-warning' : 'text-success'
                )}
              >
                {pendingRestart ? 'Yes' : 'No'}
              </p>
            </div>
            <div
              className={cn(
                'hidden lg:block p-3 rounded-2xl group-hover:scale-110 transition-transform',
                pendingRestart ? 'bg-warning/10' : 'bg-success/10'
              )}
            >
              {pendingRestart ? (
                <AlertTriangle className="w-6 h-6 text-warning" />
              ) : (
                <CheckCircle2 className="w-6 h-6 text-success" />
              )}
            </div>
          </div>
          {pendingRestart && restartRequiredBy?.[0] && (
            <p className="mt-1 lg:mt-4 text-xs text-warning wrap-anywhere lg:truncate">
              Required by: {restartRequiredBy[0]}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
