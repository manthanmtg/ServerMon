import type { ReactNode } from 'react';
import { HardDrive, MemoryStick, Monitor, Usb } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { cn, formatBytes } from '@/lib/utils';
import type { HardwareSnapshot } from '../types';
import { HardwareInfoCard, HardwareInfoRow } from './HardwareInfo';

interface InventoryProps {
  title: string;
  icon: ReactNode;
  columns: string[];
  rows: ReactNode[][];
}

function Inventory({ title, icon, columns, rows }: InventoryProps) {
  return (
    <Card className="min-w-0">
      <h3 className="flex items-center gap-2 p-4 text-sm font-semibold">
        {icon}
        {title}
        <Badge variant="secondary">{rows.length}</Badge>
      </h3>
      {rows.length === 0 ? (
        <p className="px-4 pb-5 text-sm text-muted-foreground">
          No {title.toLowerCase()} reported by this host.
        </p>
      ) : (
        <table aria-label={title} className="block w-full text-xs @min-[52rem]:table">
          <thead className="sr-only @min-[52rem]:not-sr-only">
            <tr className="border-y border-border bg-muted/50 text-left text-muted-foreground">
              {columns.map((column) => (
                <th key={column} scope="col" className="px-4 py-3 font-medium">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="grid gap-3 px-3 pb-3 @min-[36rem]:grid-cols-2 @min-[52rem]:table-row-group">
            {rows.map((row, index) => (
              <tr
                key={index}
                className="block min-w-0 rounded-lg border border-border px-3 py-1 @min-[52rem]:table-row @min-[52rem]:border-x-0 @min-[52rem]:border-b-0"
              >
                {row.map((value, i) => (
                  <td
                    key={columns[i]}
                    className="flex items-baseline justify-between gap-2 py-2 text-right font-medium wrap-anywhere @min-[52rem]:table-cell @min-[52rem]:px-4 @min-[52rem]:py-3 @min-[52rem]:text-left"
                  >
                    <span
                      aria-hidden="true"
                      className="shrink-0 font-normal text-muted-foreground @min-[52rem]:hidden"
                    >
                      {columns[i]}
                    </span>
                    <span className="min-w-0">{value}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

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
