'use client';

import { useState, type KeyboardEvent } from 'react';
import { getBatteryStatus } from '@/lib/battery';

import {
  Activity,
  Battery,
  BatteryCharging,
  Cpu,
  HardDrive,
  LoaderCircle,
  MemoryStick,
  Monitor,
  RefreshCw,
  Server,
  Thermometer,
  Usb,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn, formatBytes } from '@/lib/utils';
import type { HardwareSnapshot } from '../types';
import { DevicesPanel, MemoryPanel, StoragePanel } from './HardwareInventory';
import { HardwareInfoCard, HardwareInfoRow } from './HardwareInfo';
import { useSharedJsonPollingQuery } from '@/lib/polling/useSharedJsonPollingQuery';

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatBatteryTime(minutes: number): string {
  if (minutes <= 0) return '';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function TempGauge({ value, label }: { value: number; label: string }) {
  const pct = Math.max(0, Math.min(100, value));
  const color = value > 80 ? 'bg-destructive' : value > 60 ? 'bg-warning' : 'bg-success';
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="min-w-0 wrap-anywhere text-muted-foreground">{label}</span>
        <span
          className={cn(
            'shrink-0 font-semibold tabular-nums',
            value > 80 ? 'text-destructive' : value > 60 ? 'text-warning' : 'text-success'
          )}
        >
          {Number(value.toFixed(1))}°C
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
        <div
          className={cn('h-full rounded-full transition-all duration-500', color)}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function SensorsPanel({ snapshot }: { snapshot: HardwareSnapshot }) {
  const { main, cores, max } = snapshot.cpuTemperature;
  const sensors = snapshot.temperatureSensors ?? [
    ...(main > 0 ? [{ label: 'CPU Main', value: main }] : []),
    ...cores.map((value, i) => ({ label: `Core ${i}`, value })),
    ...(max > 0 && max !== main ? [{ label: 'CPU Max', value: max }] : []),
  ];

  return (
    <Card className="border-border/60">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Thermometer className="w-4 h-4 text-primary" />
          Temperature Sensors
        </CardTitle>
      </CardHeader>
      <CardContent>
        {sensors.length > 0 ? (
          <div className="grid grid-cols-1 @min-[30rem]:grid-cols-2 @min-[50rem]:grid-cols-3 gap-4">
            {sensors.map(({ label, value }, i) => (
              <TempGauge key={`${label}-${i}`} value={value} label={label} />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground text-center py-4">
            Temperature sensors not available on this platform
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function SystemPanel({ snapshot }: { snapshot: HardwareSnapshot }) {
  const { bios, baseboard, cpuTemperature, memory } = snapshot;
  return (
    <>
      <dl className="grid grid-cols-3 divide-x divide-border rounded-xl border border-border bg-muted/30 py-3 text-center">
        {[
          [
            'CPU temp',
            cpuTemperature.main > 0 ? `${Number(cpuTemperature.main.toFixed(1))}°C` : '—',
          ],
          ['RAM used', formatBytes(memory.used)],
          ['Disks', snapshot.disks.length],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-semibold tracking-tight tabular-nums @min-[30rem]:text-xl">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div
        className={cn(
          'grid gap-3 @min-[34rem]:grid-cols-2',
          snapshot.battery && '@min-[60rem]:grid-cols-3'
        )}
      >
        <HardwareInfoCard
          icon={<Monitor className="w-4 h-4 text-primary" />}
          title="System details"
        >
          <HardwareInfoRow label="Hostname" value={snapshot.os.hostname} />
          <HardwareInfoRow label="Platform" value={snapshot.os.platform} />
          <HardwareInfoRow label="Kernel" value={snapshot.os.kernel} />
          <HardwareInfoRow label="Arch" value={snapshot.os.arch} />
          {snapshot.os.distro && (
            <HardwareInfoRow
              label="Distro"
              value={
                <>
                  {snapshot.os.distro} {snapshot.os.release}
                </>
              }
            />
          )}
          {snapshot.system.manufacturer && (
            <HardwareInfoRow label="Manufacturer" value={snapshot.system.manufacturer} />
          )}
          {snapshot.system.model && <HardwareInfoRow label="Model" value={snapshot.system.model} />}
        </HardwareInfoCard>

        {/* CPU */}
        <HardwareInfoCard icon={<Cpu className="w-4 h-4 text-primary" />} title="CPU">
          <HardwareInfoRow label="Model" value={snapshot.cpu.brand} />
          <HardwareInfoRow label="Manufacturer" value={snapshot.cpu.manufacturer} />
          <HardwareInfoRow
            label="Cores"
            value={
              <>
                {snapshot.cpu.cores} ({snapshot.cpu.physicalCores} physical)
              </>
            }
          />
          <HardwareInfoRow label="Speed" value={<>{snapshot.cpu.speed} GHz</>} />
          {snapshot.cpu.speedMax > 0 && (
            <HardwareInfoRow label="Max Speed" value={<>{snapshot.cpu.speedMax} GHz</>} />
          )}
          {snapshot.cpu.socket && <HardwareInfoRow label="Socket" value={snapshot.cpu.socket} />}
          {snapshot.cpu.cache.l3 > 0 && (
            <HardwareInfoRow label="L3 Cache" value={<>{formatBytes(snapshot.cpu.cache.l3)}</>} />
          )}
        </HardwareInfoCard>

        {/* Battery (only shown on laptops / systems with a battery) */}
        {snapshot.battery && (
          <Card className="relative overflow-hidden border-border/60">
            {snapshot.battery.isCharging && (
              <div
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 pointer-events-none transition-all duration-700"
                style={{ height: `${Math.max(12, Math.min(100, snapshot.battery.percent))}%` }}
              >
                <div className="absolute inset-0 bg-success/[0.07]" />
                <div className="absolute inset-0 bg-gradient-to-t from-success/[0.10] via-success/[0.04] to-transparent animate-pulse" />
              </div>
            )}
            <CardHeader className="pb-2 relative z-10">
              <CardTitle className="flex items-center gap-2 text-sm">
                {snapshot.battery.isCharging ? (
                  <BatteryCharging className="w-4 h-4 text-success" />
                ) : (
                  <Battery className="w-4 h-4 text-primary" />
                )}
                Battery
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-xs relative z-10">
              <div className="mb-2">
                <div className="text-xl font-bold tracking-tight">
                  {Math.round(snapshot.battery.percent)}%
                </div>
                <div
                  className={cn(
                    'text-[11px] font-medium',
                    snapshot.battery.isCharging ? 'text-success' : 'text-muted-foreground'
                  )}
                >
                  {getBatteryStatus(snapshot.battery)}
                </div>
              </div>
              <HardwareInfoRow
                label="AC Power"
                value={snapshot.battery.acConnected ? 'Connected' : 'Disconnected'}
              />
              {getBatteryStatus(snapshot.battery) === 'Discharging' &&
                snapshot.battery.timeRemaining > 0 && (
                  <HardwareInfoRow
                    label="Remaining"
                    value={formatBatteryTime(snapshot.battery.timeRemaining)}
                  />
                )}
              {snapshot.battery.cycleCount > 0 && (
                <HardwareInfoRow label="Cycle Count" value={snapshot.battery.cycleCount} />
              )}
              {snapshot.battery.maxCapacity > 0 && snapshot.battery.designedCapacity > 0 && (
                <HardwareInfoRow
                  label="Health"
                  value={`${Math.min(
                    100,
                    Math.round(
                      (snapshot.battery.maxCapacity / snapshot.battery.designedCapacity) * 100
                    )
                  )}%`}
                />
              )}
            </CardContent>
          </Card>
        )}

        {(bios.vendor || bios.version || bios.releaseDate) && (
          <HardwareInfoCard icon={<Server className="size-4 text-primary" />} title="BIOS">
            {bios.vendor && <HardwareInfoRow label="Vendor" value={bios.vendor} />}
            {bios.version && <HardwareInfoRow label="Version" value={bios.version} />}
            {bios.releaseDate && <HardwareInfoRow label="Date" value={bios.releaseDate} />}
          </HardwareInfoCard>
        )}
        {(baseboard.manufacturer || baseboard.model || baseboard.memSlots > 0) && (
          <HardwareInfoCard icon={<Server className="size-4 text-primary" />} title="Baseboard">
            {baseboard.manufacturer && (
              <HardwareInfoRow label="Manufacturer" value={baseboard.manufacturer} />
            )}
            {baseboard.model && <HardwareInfoRow label="Model" value={baseboard.model} />}
            {baseboard.memSlots > 0 && (
              <HardwareInfoRow label="Memory Slots" value={baseboard.memSlots} />
            )}
          </HardwareInfoCard>
        )}
      </div>
    </>
  );
}

const tabs = [
  { name: 'System', icon: Server },
  { name: 'Sensors', icon: Activity },
  { name: 'Memory', icon: MemoryStick },
  { name: 'Storage', icon: HardDrive },
  { name: 'Devices', icon: Usb },
] as const;

export default function HardwarePage() {
  const [active, setActive] = useState<(typeof tabs)[number]['name']>('System');
  const {
    data: snapshot,
    loading,
    refreshing,
    error,
    refresh,
  } = useSharedJsonPollingQuery<HardwareSnapshot>({
    key: 'hardware:snapshot',
    url: '/api/modules/hardware',
    intervalMs: 15_000,
    staleTimeMs: 0,
  });

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
        next = (index + tabs.length - 1) % tabs.length;
        break;
      case 'ArrowRight':
        next = (index + 1) % tabs.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    setActive(tabs[next].name);
    document.getElementById(`hardware-tab-${next}`)?.focus();
  }

  if (!snapshot) {
    return loading ? (
      <div role="status" className="flex items-center justify-center gap-2 py-24 text-sm">
        <LoaderCircle className="size-5 animate-spin text-primary" />
        Loading hardware…
      </div>
    ) : (
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
        <p role="alert">Could not load hardware data.</p>
        <button
          type="button"
          onClick={() => void refresh()}
          className="min-h-11 rounded-lg border border-border px-4 hover:bg-accent"
        >
          Retry
        </button>
      </Card>
    );
  }

  return (
    <div className="@container min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant={snapshot.source === 'live' && !error ? 'success' : 'warning'}>
            {error ? (snapshot.source === 'mock' ? 'Stale mock' : 'Stale') : snapshot.source}
          </Badge>
          Uptime {formatUptime(snapshot.uptime)}
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={refreshing}
          aria-label="Refresh hardware snapshot"
          title="Refresh hardware snapshot"
          className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium hover:bg-accent focus-visible:outline-primary"
        >
          <RefreshCw className={cn('size-4', refreshing && 'motion-safe:animate-spin')} />
          <span className="@max-[30rem]:sr-only">Refresh</span>
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-warning">
          Refresh failed. Showing the last available snapshot.
        </p>
      )}

      <div
        role="tablist"
        aria-label="Hardware sections"
        className="grid grid-cols-5 gap-1 rounded-xl border border-border bg-muted/50 p-1"
      >
        {tabs.map(({ name, icon: Icon }, index) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`hardware-tab-${index}`}
            aria-controls={`hardware-panel-${index}`}
            aria-selected={active === name}
            tabIndex={active === name ? 0 : -1}
            onClick={() => setActive(name)}
            onKeyDown={(event) => navigate(event, index)}
            className={cn(
              'flex min-h-11 flex-col items-center justify-center gap-1 rounded-lg py-2 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-primary @min-[24rem]:text-xs @min-[34rem]:flex-row @min-[34rem]:gap-2 @min-[34rem]:text-sm',
              active === name
                ? 'bg-primary/15 text-foreground shadow-sm ring-1 ring-primary/60'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            {name}
          </button>
        ))}
      </div>
      {tabs.map(({ name }, index) => (
        <div
          role="tabpanel"
          key={name}
          id={`hardware-panel-${index}`}
          aria-labelledby={`hardware-tab-${index}`}
          tabIndex={0}
          hidden={active !== name}
          className="space-y-3 rounded-xl focus-visible:outline-primary"
        >
          {active === name && (
            <>
              {name === 'System' && <SystemPanel snapshot={snapshot} />}
              {name === 'Sensors' && <SensorsPanel snapshot={snapshot} />}
              {name === 'Memory' && <MemoryPanel snapshot={snapshot} />}
              {name === 'Storage' && <StoragePanel disks={snapshot.disks} />}
              {name === 'Devices' && <DevicesPanel gpus={snapshot.gpus} usb={snapshot.usb} />}
            </>
          )}
        </div>
      ))}
    </div>
  );
}
