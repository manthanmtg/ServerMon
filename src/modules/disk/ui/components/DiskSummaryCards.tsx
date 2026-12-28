'use client';

import { Activity, Database, ShieldCheck, Zap } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { formatBytes } from '@/lib/utils';
import type { SystemMetric } from '@/lib/MetricsContext';
import type { DiskHealthDrive } from '../DiskPage';
import type { DiskSettings } from '../DiskSettingsModal';

type DiskMetric = SystemMetric['disks'][number];

interface DiskSummaryCardsProps {
  disks: DiskMetric[];
  drives: DiskHealthDrive[];
  loadingHealth?: boolean;
  healthError?: string | null;
  primaryDisk?: DiskMetric;
  settings: DiskSettings;
  totalIORead: number;
  totalIOWrite: number;
}

export function DiskSummaryCards({
  disks,
  drives,
  loadingHealth,
  healthError,
  primaryDisk,
  settings,
  totalIORead,
  totalIOWrite,
}: DiskSummaryCardsProps) {
  const readings = drives.map((drive) => drive.smartStatus?.trim().toLowerCase());
  const warning = readings.some((status) => status && /fail|degraded/.test(status));
  const healthy = readings.length > 0 && readings.every((status) => status === 'ok');
  const healthLabel = loadingHealth
    ? 'Checking…'
    : healthError
      ? 'Unavailable'
      : warning
        ? 'Needs attention'
        : healthy
          ? 'Optimal'
          : 'Unverified';
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 lg:gap-4 wrap-anywhere">
      <Card className="border-border/50 bg-card/50 shadow-sm">
        <CardContent className="max-lg:p-2 lg:pt-6">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[11px] font-bold uppercase lg:tracking-widest text-muted-foreground">
              Main Storage
            </p>
            <Database className="hidden lg:block w-4 h-4 text-primary/40" aria-hidden="true" />
          </div>
          <div className="flex items-baseline gap-2">
            <h3 className="text-base lg:text-2xl font-bold tracking-tight tabular-nums">
              {primaryDisk?.use.toFixed(1) || 0}%
            </h3>
            <p className="hidden lg:block text-xs text-muted-foreground">capacity used</p>
          </div>
          <div
            className="mt-3 h-1.5 w-full bg-secondary rounded-full overflow-hidden"
            role="progressbar"
            aria-valuenow={primaryDisk?.use || 0}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${primaryDisk?.mount || 'Main'} storage usage`}
          >
            <div
              className={`h-full transition-all duration-1000 ${(primaryDisk?.use || 0) > 90 ? 'bg-destructive' : (primaryDisk?.use || 0) > 75 ? 'bg-warning' : 'bg-primary'}`}
              style={{ width: `${primaryDisk?.use || 0}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap justify-between text-[10px] text-muted-foreground font-medium tabular-nums">
            <span>
              {primaryDisk ? formatBytes(primaryDisk.used, settings.unitSystem) : '0 B'} used
            </span>
            <span>{primaryDisk ? formatBytes(primaryDisk.size, settings.unitSystem) : '0 B'}</span>
          </div>
        </CardContent>
      </Card>

      <Card className="border-border/50 bg-card/50 shadow-sm">
        <CardContent className="max-lg:p-2 lg:pt-6">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[11px] font-bold uppercase lg:tracking-widest text-muted-foreground">
              Live Throughput
            </p>
            <Zap className="hidden lg:block w-4 h-4 text-warning/40" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <span
                  className="w-4 h-4 rounded-sm bg-success/10 border border-success/20 flex items-center justify-center text-[9px] font-black text-success"
                  aria-label="Read"
                >
                  R
                </span>
                <span className="text-xs font-semibold tabular-nums">
                  {formatBytes(totalIORead, settings.unitSystem)}/s
                </span>
              </div>
              <span
                className="hidden lg:block text-[10px] text-muted-foreground uppercase font-bold"
                aria-hidden="true"
              >
                Read
              </span>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <span
                  className="w-4 h-4 rounded-sm bg-primary/10 border border-primary/20 flex items-center justify-center text-[9px] font-black text-primary"
                  aria-label="Write"
                >
                  W
                </span>
                <span className="text-xs font-semibold tabular-nums">
                  {formatBytes(totalIOWrite, settings.unitSystem)}/s
                </span>
              </div>
              <span
                className="hidden lg:block text-[10px] text-muted-foreground uppercase font-bold"
                aria-hidden="true"
              >
                Write
              </span>
            </div>
          </div>
          <div className="mt-3 hidden lg:flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border/30 pt-2">
            <span className="text-[10px] text-muted-foreground truncate">Total Activity:</span>
            <span className="min-w-0 text-xs font-mono font-bold text-primary tabular-nums">
              {formatBytes(totalIORead + totalIOWrite, settings.unitSystem)}/s
            </span>
          </div>
        </CardContent>
      </Card>

      <Card className="border-border/50 bg-card/50 shadow-sm">
        <CardContent className="max-lg:p-2 lg:pt-6">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[11px] font-bold uppercase lg:tracking-widest text-muted-foreground">
              Disk Health
            </p>
            <ShieldCheck
              className="hidden lg:block w-4 h-4 text-muted-foreground"
              aria-hidden="true"
            />
          </div>
          <h3
            className={`text-base lg:text-lg font-bold ${warning ? 'text-destructive' : healthy ? 'text-success' : 'text-muted-foreground'}`}
          >
            {healthLabel}
          </h3>
          {!loadingHealth && !healthError && (
            <p className="text-[10px] text-muted-foreground tabular-nums">
              {drives.length} physical drive{drives.length !== 1 ? 's' : ''} detected.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="border-border/50 bg-card/50 shadow-sm">
        <CardContent className="max-lg:p-2 lg:pt-6">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[11px] font-bold uppercase lg:tracking-widest text-muted-foreground">
              Mount Points
            </p>
            <Activity className="hidden lg:block w-4 h-4 text-primary/40" aria-hidden="true" />
          </div>
          <div className="flex items-baseline gap-2">
            <h3 className="text-base lg:text-2xl font-bold tracking-tight tabular-nums">
              {disks.length}
            </h3>
          </div>
          <div className="mt-4 hidden lg:flex flex-wrap gap-1.5">
            {disks.slice(0, 3).map((disk, index) => (
              <Badge
                key={index}
                variant="outline"
                className="text-[9px] max-w-full px-1 py-0 min-h-4 border-muted-foreground/20 bg-muted/5 font-mono"
              >
                {disk.mount === '/' ? 'root' : disk.mount.split('/').pop()}
              </Badge>
            ))}
            {disks.length > 3 && (
              <span className="text-[9px] text-muted-foreground">+{disks.length - 3} more</span>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
