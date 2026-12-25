'use client';

import {
  AlertTriangle,
  CheckCircle,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { CertificatesSnapshot } from '../types';
import { useSharedJsonPollingQuery } from '@/lib/polling/useSharedJsonPollingQuery';

export default function CertificatesWidget() {
  const {
    data: snapshot,
    error,
    loading: initialLoad,
    refresh,
  } = useSharedJsonPollingQuery<CertificatesSnapshot>({
    key: 'certificates:list',
    url: '/api/modules/certificates',
    intervalMs: 60_000,
    staleTimeMs: 0,
  });

  if (initialLoad && !snapshot) {
    return (
      <Card className="border-border/60">
        <CardContent
          role="status"
          aria-label="Loading certificates summary"
          className="flex items-center justify-center py-12"
        >
          <LoaderCircle className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
        </CardContent>
      </Card>
    );
  }

  const hasInitialError = !snapshot && Boolean(error);
  const s = snapshot?.summary;

  return (
    <Card className="border-border/60">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary" aria-hidden="true" />
            Certificates
          </CardTitle>
          <Badge
            variant={
              hasInitialError ? 'destructive' : snapshot?.source === 'live' ? 'success' : 'warning'
            }
            className="text-[10px]"
          >
            {hasInitialError ? 'Error' : snapshot?.source || 'unknown'}
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          <div className="flex items-center gap-1.5">
            <CheckCircle className="w-3 h-3 text-success" aria-hidden="true" />
            <span className="text-muted-foreground">Valid</span>
            <span className="ml-auto font-semibold tabular-nums">
              {hasInitialError ? '--' : (s?.valid ?? 0)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-3 h-3 text-warning" aria-hidden="true" />
            <span className="text-muted-foreground">Expiring</span>
            <span
              className={cn(
                'ml-auto font-semibold tabular-nums',
                (s?.expiringSoon ?? 0) > 0 && 'text-warning'
              )}
            >
              {hasInitialError ? '--' : (s?.expiringSoon ?? 0)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <XCircle className="w-3 h-3 text-destructive" aria-hidden="true" />
            <span className="text-muted-foreground">Expired</span>
            <span
              className={cn(
                'ml-auto font-semibold tabular-nums',
                (s?.expired ?? 0) > 0 && 'text-destructive'
              )}
            >
              {hasInitialError ? '--' : (s?.expired ?? 0)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
            <span className="text-muted-foreground">Total</span>
            <span className="ml-auto font-semibold tabular-nums">
              {hasInitialError ? '--' : (s?.total ?? 0)}
            </span>
          </div>
        </div>
        {s?.nearestDomain && s.nearestExpiry !== null && (
          <div
            className={cn(
              'mt-3 flex items-center gap-2 rounded-lg px-3 py-2 text-xs border',
              s.nearestExpiry <= 7
                ? 'bg-destructive/5 border-destructive/20'
                : s.nearestExpiry <= 30
                  ? 'bg-warning/5 border-warning/20'
                  : 'bg-success/5 border-success/20'
            )}
          >
            <span
              className={cn(
                'font-medium min-w-0 break-words',
                s.nearestExpiry <= 7
                  ? 'text-destructive'
                  : s.nearestExpiry <= 30
                    ? 'text-warning'
                    : 'text-success'
              )}
            >
              {s.nearestDomain}: {s.nearestExpiry}d until expiry
            </span>
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
          >
            <span className="min-w-0 flex-1">
              {snapshot
                ? 'Unable to refresh certificate data. Showing the last known values.'
                : 'Unable to load certificate data.'}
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
    </Card>
  );
}
