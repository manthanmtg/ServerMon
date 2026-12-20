'use client';

import { motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { FirewallSnapshot } from '../types';
import { useSharedJsonPollingQuery } from '@/lib/polling/useSharedJsonPollingQuery';

const MotionCard = motion.create(Card);

function scoreToneClasses(score: number): string {
  if (score >= 85) return 'text-success border-success/30 bg-success/10';
  if (score >= 65) return 'text-warning border-warning/30 bg-warning/10';
  return 'text-destructive border-destructive/30 bg-destructive/10';
}

export default function FirewallWidget() {
  const reducedMotion = useReducedMotion() ?? false;
  const {
    data: snapshot,
    error,
    loading: initialLoad,
    refresh,
  } = useSharedJsonPollingQuery<FirewallSnapshot>({
    key: 'firewall:rules',
    url: '/api/modules/firewall',
    intervalMs: 30_000,
    staleTimeMs: 0,
  });

  if (initialLoad && !snapshot) {
    return (
      <Card className="border-border/70 bg-card/85">
        <CardContent
          role="status"
          aria-label="Loading firewall summary"
          className="flex items-center justify-center py-12"
        >
          <LoaderCircle className="h-5 w-5 animate-spin text-primary" />
        </CardContent>
      </Card>
    );
  }

  const hasInitialError = !snapshot && Boolean(error);
  const score = snapshot?.summary.healthScore ?? 0;

  return (
    <MotionCard
      initial={reducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: 'easeOut' }}
      whileHover={reducedMotion ? undefined : { scale: 1.01 }}
      whileTap={reducedMotion ? undefined : { scale: 0.99 }}
      tabIndex={0}
      className="overflow-hidden border-border/70 bg-card/85 shadow-sm shadow-black/10 backdrop-blur-sm transition-colors duration-200 hover:border-primary/40 hover:shadow-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
            Firewall
          </CardTitle>
          <Badge variant={snapshot?.enabled ? 'success' : 'warning'} className="text-[10px]">
            {hasInitialError
              ? 'Error'
              : snapshot?.enabled
                ? 'Active'
                : snapshot?.available
                  ? 'Inactive'
                  : 'Unavailable'}
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex items-center gap-4">
          <div
            className={cn(
              'flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border text-xl font-bold tabular-nums transition-colors duration-300',
              hasInitialError
                ? 'border-border/70 bg-muted/40 text-muted-foreground'
                : scoreToneClasses(score)
            )}
            aria-label={
              hasInitialError
                ? 'Firewall health score unavailable'
                : `Firewall health score ${score}`
            }
          >
            {hasInitialError ? '--' : score}
          </div>
          <div className="grid flex-1 grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <LockKeyhole className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
              <span className="text-muted-foreground">Default In</span>
              <span className="ml-auto font-semibold capitalize">
                {snapshot?.defaultIncoming || '--'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="h-3 w-3 shrink-0 text-success" aria-hidden="true" />
              <span className="text-muted-foreground">Rules</span>
              <span className="ml-auto font-semibold tabular-nums">
                {snapshot?.summary.rulesCount ?? 0}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <AlertTriangle className="h-3 w-3 shrink-0 text-warning" aria-hidden="true" />
              <span className="text-muted-foreground">Exposed</span>
              <span
                className={cn(
                  'ml-auto font-semibold tabular-nums',
                  (snapshot?.summary.exposedWellKnownCount ?? 0) > 0 && 'text-destructive'
                )}
              >
                {snapshot?.summary.exposedWellKnownCount ?? 0}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Shield className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="text-muted-foreground">Backend</span>
              <span className="ml-auto font-semibold uppercase">{snapshot?.backend ?? 'none'}</span>
            </div>
          </div>
        </div>
        {error && (
          <div
            role="alert"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
          >
            <span className="min-w-0 flex-1">
              {snapshot
                ? 'Unable to refresh firewall data. Showing the last known values.'
                : 'Unable to load firewall data.'}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] shrink-0"
              onClick={() => void refresh()}
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Retry
            </Button>
          </div>
        )}
      </CardContent>
    </MotionCard>
  );
}
