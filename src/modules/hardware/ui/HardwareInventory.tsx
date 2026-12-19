import { Inventory } from '@/components/modules/Inventory';
import { HardDrive, MemoryStick, Monitor, Usb } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { cn, formatBytes } from '@/lib/utils';
import type { HardwareSnapshot } from '../types';
import { HardwareInfoCard, HardwareInfoRow } from './HardwareInfo';

export function MemoryPanel({ snapshot }: { snapshot: HardwareSnapshot }) {
  const { memory } = snapshot;
  const percent = memory.total > 0 ? (memory.used / memory.total) * 100 : 0;
  return (
    <>
      <HardwareInfoCard
        icon={<MemoryStick className="size-4 text-primary" />}
        title="Memory usage"
        contentClassName="space-y-3 text-xs"
      >
        <div className="grid gap-x-6 gap-y-2 @min-[36rem]:grid-cols-2">
          <HardwareInfoRow label="Total" value={formatBytes(memory.total)} />
          <HardwareInfoRow label="Available" value={formatBytes(memory.available)} />
          <HardwareInfoRow
            label="Used"
            value={`${formatBytes(memory.used)} (${percent.toFixed(1)}%)`}
          />
          {memory.swaptotal > 0 && (
            <HardwareInfoRow
              label="Swap used"
              value={`${formatBytes(memory.swapused)} / ${formatBytes(memory.swaptotal)}`}
            />
          )}
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-secondary">
          <div
            className={cn(
              'h-full rounded-full',
              percent > 90 ? 'bg-destructive' : percent > 70 ? 'bg-warning' : 'bg-primary'
            )}
            style={{ width: `${percent}%` }}
          />
        </div>
      </HardwareInfoCard>
      <Inventory
        title="Memory Modules"
        icon={<MemoryStick className="size-4 text-primary" />}
        columns={['Bank', 'Size', 'Type', 'Speed', 'Manufacturer', 'Part']}
        rows={snapshot.memoryLayout.map((m, i) => [
          m.bank || `Slot ${i}`,
          formatBytes(m.size),
          m.type || '—',
          m.clockSpeed > 0 ? `${m.clockSpeed} MHz` : '—',
          m.manufacturer || '—',
          m.partNum || '—',
        ])}
      />
    </>
  );
}

export function StoragePanel({ disks }: Pick<HardwareSnapshot, 'disks'>) {
  return (
    <Inventory
      title="Storage Devices"
      icon={<HardDrive className="size-4 text-primary" />}
      columns={['Device', 'Name', 'Type', 'Size', 'Interface', 'SMART', 'Temp']}
      rows={disks.map((d) => [
        d.device,
        d.name,
        d.type,
        d.size > 0 ? formatBytes(d.size) : '—',
        d.interfaceType || '—',
        <Badge
          key="smart"
          variant={
            d.smartStatus === 'OK'
              ? 'success'
              : d.smartStatus === 'unknown'
                ? 'secondary'
                : 'destructive'
          }
        >
          {d.smartStatus}
        </Badge>,
        d.temperature > 0 ? `${d.temperature}°C` : '—',
      ])}
    />
  );
}

export function DevicesPanel({ gpus, usb }: Pick<HardwareSnapshot, 'gpus' | 'usb'>) {
  if (!gpus.length && !usb.length) {
    return (
      <Card className="p-5 text-sm text-muted-foreground">
        No GPU or USB devices reported by this host.
      </Card>
    );
  }
  return (
    <>
      {gpus.length > 0 && (
        <HardwareInfoCard
          icon={<Monitor className="size-4 text-primary" />}
          title="GPU"
          contentClassName="grid gap-3 text-xs @min-[36rem]:grid-cols-2 @min-[60rem]:grid-cols-3"
        >
          {gpus.map((gpu, i) => (
            <div key={i} className="min-w-0 space-y-2 rounded-lg border border-border p-3">
              <p className="font-medium wrap-anywhere">
                {gpu.vendor} {gpu.model}
              </p>
              {gpu.vram > 0 && <HardwareInfoRow label="VRAM" value={`${gpu.vram} MB`} />}
              {gpu.driver && <HardwareInfoRow label="Driver" value={gpu.driver} />}
              {gpu.temperatureGpu > 0 && (
                <HardwareInfoRow label="Temperature" value={`${gpu.temperatureGpu}°C`} />
              )}
              {gpu.utilizationGpu > 0 && (
                <HardwareInfoRow label="Utilization" value={`${gpu.utilizationGpu}%`} />
              )}
            </div>
          ))}
        </HardwareInfoCard>
      )}
      {usb.length > 0 && (
        <Inventory
          title="USB Devices"
          icon={<Usb className="size-4 text-primary" />}
          columns={['Name', 'Bus', 'Type']}
          rows={usb.map((device) => [device.name, device.bus, device.type || 'Device'])}
        />
      )}
    </>
  );
}
