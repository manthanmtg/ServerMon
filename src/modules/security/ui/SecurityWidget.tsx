'use client';

import { AlertTriangle, Ban, LoaderCircle, Shield, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { SecuritySnapshot } from '../types';
import { useSharedJsonPollingQuery } from '@/lib/polling/useSharedJsonPollingQuery';

function ScoreGauge({ score }: { score: number }) {
  const clampedScore = Math.min(100, Math.max(0, score));
  const circumference = 2 * Math.PI * 18;
  const offset = circumference - (score / 100) * circumference;
  const color =
    score >= 80 ? 'var(--success)' : score >= 60 ? 'var(--warning)' : 'var(--destructive)';
  return (
    <div
      role="meter"
      aria-label="Security score"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clampedScore}
      aria-valuetext={`${clampedScore} out of 100`}
      className="relative w-14 h-14"
    >
      <svg aria-hidden="true" className="w-full h-full -rotate-90" viewBox="0 0 44 44">
        <circle cx="22" cy="22" r="18" fill="none" stroke="var(--border)" strokeWidth="3" />
        <circle
          cx="22"
          cy="22"
          r="18"
          fill="none"
          stroke={color}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-all duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="text-xs font-bold">{score}</span>
      </div>
    </div>
  );
}

export default function SecurityWidget() {
  const { data: snapshot, loading: initialLoad } = useSharedJsonPollingQuery<SecuritySnapshot>({
    key: 'security:checks',
    url: '/api/modules/security',
    intervalMs: 30_000,
    staleTimeMs: 0,
  });

  if (initialLoad && !snapshot) {
    return (
      <Card className="border-border/60 shadow-sm">
        <CardContent
          role="status"
          aria-live="polite"
          className="flex items-center justify-center py-12"
        >
          <LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin text-primary" />
          <span className="sr-only">Loading security summary…</span>
        </CardContent>
      </Card>
    );
  }

  const s = snapshot?.summary;

  return (
    <Card className="group overflow-hidden border-border/60 shadow-sm transition-all duration-300 hover:border-primary/20 hover:shadow-[0_12px_32px_-24px_var(--primary)]">
      <CardHeader className="border-b border-border/40 bg-muted/20 pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary transition-transform duration-300 group-hover:scale-105">
              <Shield aria-hidden="true" className="h-4 w-4" />
            </span>
            Security
          </CardTitle>
          <Badge
            variant={snapshot?.source === 'live' ? 'success' : 'warning'}
            className="text-[10px]"
          >
            {snapshot?.source || 'unknown'}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="pt-4">
        <div className="flex items-center gap-4">
          <ScoreGauge score={snapshot?.score ?? 0} />
          <div className="flex-1 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <div className="flex min-h-7 items-center gap-1.5 rounded-md px-2 transition-colors hover:bg-accent/30">
              <ShieldCheck aria-hidden="true" className="w-3 h-3 text-success" />
              <span className="text-muted-foreground">Passed</span>
              <span className="ml-auto font-semibold">{s?.passed ?? 0}</span>
            </div>
            <div className="flex min-h-7 items-center gap-1.5 rounded-md px-2 transition-colors hover:bg-accent/30">
              <ShieldAlert aria-hidden="true" className="w-3 h-3 text-destructive" />
              <span className="text-muted-foreground">Failed</span>
              <span
                className={cn('ml-auto font-semibold', (s?.failed ?? 0) > 0 && 'text-destructive')}
              >
                {s?.failed ?? 0}
              </span>
            </div>
            <div className="flex min-h-7 items-center gap-1.5 rounded-md px-2 transition-colors hover:bg-accent/30">
              <AlertTriangle aria-hidden="true" className="w-3 h-3 text-warning" />
              <span className="text-muted-foreground">Warnings</span>
              <span
                className={cn('ml-auto font-semibold', (s?.warnings ?? 0) > 0 && 'text-warning')}
              >
                {s?.warnings ?? 0}
              </span>
            </div>
            <div className="flex min-h-7 items-center gap-1.5 rounded-md px-2 transition-colors hover:bg-accent/30">
              <Ban aria-hidden="true" className="w-3 h-3 text-muted-foreground" />
              <span className="text-muted-foreground">Banned</span>
              <span className="ml-auto font-semibold">{s?.bannedIps ?? 0}</span>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
