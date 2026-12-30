'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle,
  Clock,
  Globe,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { CertificatesSnapshot } from '../types';
import { useSharedJsonPollingQuery } from '@/lib/polling/useSharedJsonPollingQuery';

interface RenewalResponse {
  success: boolean;
  output: string;
}

function isRenewalResponse(value: unknown): value is RenewalResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { success?: unknown }).success === 'boolean' &&
    typeof (value as { output?: unknown }).output === 'string'
  );
}

function extractApiError(value: unknown): string | null {
  if (typeof value === 'object' && value !== null) {
    const errorValue = (value as { error?: unknown }).error;
    if (typeof errorValue === 'string' && errorValue.trim().length > 0) {
      return errorValue;
    }
  }
  return null;
}

function expiryColor(days: number): string {
  if (days < 0) return 'text-destructive';
  if (days <= 7) return 'text-destructive';
  if (days <= 30) return 'text-warning';
  return 'text-success';
}

function expiryBg(days: number): string {
  if (days < 0) return 'bg-destructive/5 border-destructive/20';
  if (days <= 7) return 'bg-destructive/5 border-destructive/20';
  if (days <= 30) return 'bg-warning/5 border-warning/20';
  return 'bg-success/5 border-success/20';
}

export default function CertificatesPage() {
  const {
    data: snapshot,
    error,
    loading,
    refreshing,
    refresh,
  } = useSharedJsonPollingQuery<CertificatesSnapshot>({
    key: 'certificates:list',
    url: '/api/modules/certificates',
    intervalMs: 60_000,
    staleTimeMs: 0,
  });
  const [renewing, setRenewing] = useState<string | null>(null);
  const [renewResult, setRenewResult] = useState<{
    domain: string;
    success: boolean;
    output: string;
  } | null>(null);

  const handleRenew = async (domain: string) => {
    setRenewing(domain);
    setRenewResult(null);
    try {
      const res = await fetch('/api/modules/certificates/renew', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain }),
      });
      let data: unknown = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (!res.ok) {
        const errorMessage = extractApiError(data) ?? `Request failed (${res.status})`;
        setRenewResult({ domain, success: false, output: errorMessage });
        return;
      }
      const result = isRenewalResponse(data)
        ? data
        : { success: false, output: 'Invalid renewal response' };
      setRenewResult({ domain, ...result });
      if (result.success) void refresh();
    } catch {
      setRenewResult({ domain, success: false, output: 'Request failed' });
    } finally {
      setRenewing(null);
    }
  };

  if (loading && !snapshot) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-center gap-3 py-24"
      >
        <LoaderCircle aria-hidden="true" className="h-6 w-6 animate-spin text-primary" />
        <span className="text-sm text-muted-foreground">Loading certificates...</span>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <Card role="alert" className="border-destructive/30 bg-destructive/5">
        <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <AlertTriangle aria-hidden="true" className="h-6 w-6 text-destructive" />
          <div className="space-y-1">
            <p className="text-sm font-medium">Failed to load certificates</p>
            <p className="text-xs text-muted-foreground">
              {error?.message || 'An unexpected error occurred while fetching certificate status.'}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[44px] sm:min-h-0"
            onClick={() => void refresh()}
          >
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <Card role="alert" className="border-warning/30 bg-warning/5">
          <CardContent className="flex items-center justify-between flex-wrap gap-3 py-3">
            <div className="flex items-center gap-2 text-xs text-warning min-w-0">
              <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span className="truncate">
                Refresh failed: {error.message}. Showing last known status.
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-[44px] sm:min-h-0"
              onClick={() => void refresh()}
            >
              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
              Retry
            </Button>
          </CardContent>
        </Card>
      )}
      {/* Summary Cards */}
      <section aria-label="Certificate summary" className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <ShieldCheck aria-hidden="true" className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{snapshot.summary.total}</p>
                <p className="text-xs text-muted-foreground">Total Certs</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
                <CheckCircle aria-hidden="true" className="w-5 h-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold">{snapshot.summary.valid}</p>
                <p className="text-xs text-muted-foreground">Valid</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-warning/10 flex items-center justify-center">
                <AlertTriangle aria-hidden="true" className="w-5 h-5 text-warning" />
              </div>
              <div>
                <p className="text-2xl font-bold">{snapshot.summary.expiringSoon}</p>
                <p className="text-xs text-muted-foreground">Expiring Soon</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-destructive/10 flex items-center justify-center">
                <XCircle aria-hidden="true" className="w-5 h-5 text-destructive" />
              </div>
              <div>
                <p className="text-2xl font-bold">{snapshot.summary.expired}</p>
                <p className="text-xs text-muted-foreground">Expired</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Certbot Timer */}
      {snapshot.certbotTimer && (
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3">
                <Clock aria-hidden="true" className="w-4 h-4 text-primary shrink-0" />
                <span className="text-sm font-medium">Auto-Renewal Timer</span>
              </div>
              <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-xs">
                <Badge
                  variant={snapshot.certbotTimer.active ? 'success' : 'warning'}
                  className="text-[10px]"
                >
                  {snapshot.certbotTimer.active ? 'Active' : 'Inactive'}
                </Badge>
                {snapshot.certbotTimer.nextRun && (
                  <span className="text-muted-foreground">
                    Next:{' '}
                    <span className="font-medium text-foreground">
                      {snapshot.certbotTimer.nextRun}
                    </span>
                  </span>
                )}
                {snapshot.certbotTimer.lastRun && (
                  <span className="text-muted-foreground">
                    Last:{' '}
                    <span className="font-medium text-foreground">
                      {snapshot.certbotTimer.lastRun}
                    </span>
                  </span>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Renewal Result */}
      {renewResult && (
        <Card
          role={renewResult.success ? 'status' : 'alert'}
          aria-live={renewResult.success ? 'polite' : 'assertive'}
          className={cn(
            'border',
            renewResult.success
              ? 'border-success/30 bg-success/5'
              : 'border-destructive/30 bg-destructive/5'
          )}
        >
          <CardContent className="pt-4 pb-4">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="flex items-center gap-2 min-w-0">
                {renewResult.success ? (
                  <CheckCircle aria-hidden="true" className="w-4 h-4 text-success shrink-0" />
                ) : (
                  <XCircle aria-hidden="true" className="w-4 h-4 text-destructive shrink-0" />
                )}
                <span className="text-sm font-medium break-words">
                  {renewResult.success ? 'Renewal successful' : 'Renewal failed'} for{' '}
                  {renewResult.domain}
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setRenewResult(null)}
                aria-label="Dismiss renewal result"
                className="h-11 w-11 sm:h-7 sm:w-7 shrink-0 text-muted-foreground hover:text-foreground"
              >
                <X aria-hidden="true" className="w-3.5 h-3.5" />
              </Button>
            </div>
            <pre className="text-xs text-muted-foreground whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
              {renewResult.output}
            </pre>
          </CardContent>
        </Card>
      )}

      {/* Certificates List */}
      <Card className="border-border/60">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Globe aria-hidden="true" className="w-4 h-4 text-primary shrink-0" />
              Certificates
            </CardTitle>
            <div className="flex items-center flex-wrap gap-2">
              <Badge
                variant={snapshot.certbotAvailable ? 'success' : 'warning'}
                className="text-[10px]"
              >
                {snapshot.certbotAvailable ? 'Certbot Available' : 'Certbot Not Found'}
              </Badge>
              <Badge
                variant={snapshot.source === 'live' ? 'success' : 'warning'}
                className="text-[10px]"
              >
                {snapshot.source}
              </Badge>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => void refresh()}
                disabled={refreshing}
                aria-label="Refresh certificates"
                title="Refresh"
                className="h-11 w-11 sm:h-8 sm:w-8 text-muted-foreground hover:text-foreground"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={cn('w-3.5 h-3.5', refreshing && 'animate-spin')}
                />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {snapshot.certificates.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
              <ShieldCheck aria-hidden="true" className="w-8 h-8 text-muted-foreground/50" />
              <p className="text-sm font-medium text-muted-foreground">No certificates found</p>
              <p className="text-xs text-muted-foreground/80">
                Managed TLS certificates will appear here once provisioned.
              </p>
            </div>
          ) : (
            <ul aria-label="Managed certificates" className="space-y-3">
              {snapshot.certificates.map((cert) => (
                <li
                  key={cert.name}
                  className={cn('rounded-lg border p-4 space-y-3', expiryBg(cert.daysUntilExpiry))}
                >
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Globe aria-hidden="true" className="w-4 h-4 text-primary shrink-0" />
                      <span className="font-medium text-sm truncate">{cert.name}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge
                        variant={
                          cert.isExpired
                            ? 'destructive'
                            : cert.isExpiringSoon
                              ? 'warning'
                              : 'success'
                        }
                        className="text-[10px]"
                      >
                        {cert.isExpired
                          ? 'Expired'
                          : cert.isExpiringSoon
                            ? 'Expiring Soon'
                            : 'Valid'}
                      </Badge>
                      <span
                        className={cn('text-xs font-semibold', expiryColor(cert.daysUntilExpiry))}
                      >
                        {cert.daysUntilExpiry < 0
                          ? `Expired ${Math.abs(cert.daysUntilExpiry)}d ago`
                          : `${cert.daysUntilExpiry}d remaining`}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="flex items-start gap-1.5 min-w-0">
                      <Globe
                        aria-hidden="true"
                        className="w-3 h-3 text-muted-foreground shrink-0 mt-0.5"
                      />
                      <span className="text-muted-foreground shrink-0">Domains:</span>
                      <span className="font-medium break-words min-w-0">
                        {cert.domains.join(', ')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Calendar
                        aria-hidden="true"
                        className="w-3 h-3 text-muted-foreground shrink-0"
                      />
                      <span className="text-muted-foreground shrink-0">Expires:</span>
                      <span className="font-medium">
                        {new Date(cert.expiryDate).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                  {cert.certPath && (
                    <div className="text-[10px] font-mono text-muted-foreground truncate">
                      {cert.certPath}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-[44px] sm:min-h-0"
                      onClick={() => handleRenew(cert.name)}
                      disabled={renewing !== null}
                      aria-busy={renewing === cert.name || undefined}
                      aria-label={`Renew certificate for ${cert.name}`}
                    >
                      {renewing === cert.name ? (
                        <LoaderCircle aria-hidden="true" className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw aria-hidden="true" className="w-3 h-3" />
                      )}
                      Renew
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
