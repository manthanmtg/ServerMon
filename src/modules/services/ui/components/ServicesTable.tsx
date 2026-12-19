import { memo, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  Pause,
  Play,
  Power,
  RotateCcw,
  Shield,
  Square,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn, formatBytes } from '@/lib/utils';
import type { ServiceUnit } from '../../types';
import { ServiceLogPanel } from './ServiceLogPanel';

export type ServiceAction = 'start' | 'stop' | 'restart' | 'enable' | 'disable' | 'reload';
export type ServicesSortField = 'name' | 'status' | 'cpu' | 'memory' | 'uptime' | 'restarts';
export type ServicesSortDir = 'asc' | 'desc';

interface ServicesTableProps {
  services: ServiceUnit[];
  totalServices: number;
  expandedService: string | null;
  pendingAction: string | null;
  sortField: ServicesSortField;
  sortDir: ServicesSortDir;
  onToggleExpanded: (serviceName: string | null) => void;
  onToggleSort: (field: ServicesSortField) => void;
  onRunAction: (serviceName: string, action: ServiceAction) => void;
}

function formatUptime(seconds: number): string {
  if (seconds <= 0) return '-';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function statusVariant(state: string): 'success' | 'warning' | 'destructive' | 'secondary' {
  if (state === 'active') return 'success';
  if (state === 'activating' || state === 'deactivating' || state === 'reloading') return 'warning';
  if (state === 'failed') return 'destructive';
  return 'secondary';
}

function subStateIcon(sub: string) {
  if (sub === 'running') return <Play className="w-3.5 h-3.5" />;
  if (sub === 'exited') return <Square className="w-3.5 h-3.5" />;
  if (sub === 'failed') return <XCircle className="w-3.5 h-3.5" />;
  if (sub === 'dead') return <Power className="w-3.5 h-3.5" />;
  if (sub === 'waiting' || sub === 'start-pre' || sub === 'start')
    return <LoaderCircle className="w-3.5 h-3.5 motion-safe:animate-spin" />;
  if (sub === 'auto-restart') return <RotateCcw className="w-3.5 h-3.5 motion-safe:animate-spin" />;
  return <Pause className="w-3.5 h-3.5" />;
}

function sortIcon(
  activeField: ServicesSortField,
  sortDir: ServicesSortDir,
  field: ServicesSortField
) {
  if (activeField !== field) return <ArrowUpDown className="w-3 h-3 text-muted-foreground/50" />;
  return sortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />;
}

const actionStyles = {
  stop: { label: 'Stop', icon: Square, color: 'text-destructive' },
  start: { label: 'Start', icon: Play, color: 'text-success' },
  restart: { label: 'Restart', icon: RotateCcw, color: 'text-primary' },
  disable: { label: 'Disable', icon: Shield, color: 'text-muted-foreground' },
  enable: { label: 'Enable', icon: CheckCircle, color: 'text-success' },
};

const columns = [
  { label: 'Name', field: 'name', width: '' },
  { label: 'Status', field: 'status', width: 'w-36' },
  { label: 'PID', field: null, width: 'w-16' },
  { label: 'CPU', field: 'cpu', width: 'w-20' },
  { label: 'Memory', field: 'memory', width: 'w-28' },
  { label: 'Uptime', field: 'uptime', width: 'w-24' },
  { label: 'Restarts', field: 'restarts', width: 'w-24' },
  { label: 'Enabled', field: null, width: 'w-20' },
  { label: 'Actions', field: null, width: 'w-40' },
] as const;

export function ServiceSortControls({
  sortField,
  sortDir,
  onToggleSort,
}: Pick<ServicesTableProps, 'sortField' | 'sortDir' | 'onToggleSort'>) {
  return (
    <div className="flex items-center gap-2 @min-[64rem]:hidden">
      <label className="flex items-center gap-2">
        <span className="@max-[32rem]:sr-only">Sort by</span>
        <select
          className="h-11 min-h-11 min-w-0 rounded-lg border border-border bg-card px-2 text-sm"
          value={sortField}
          onChange={(event) => onToggleSort(event.target.value as ServicesSortField)}
        >
          {columns.map(
            ({ field, label }) =>
              field && (
                <option key={field} value={field}>
                  {label}
                </option>
              )
          )}
        </select>
      </label>
      <button
        type="button"
        className="flex size-11 items-center justify-center rounded-lg border border-border bg-card hover:bg-accent"
        aria-label={sortDir === 'asc' ? 'Sort descending' : 'Sort ascending'}
        onClick={() => onToggleSort(sortField)}
      >
        {sortDir === 'asc' ? <ArrowUp className="size-4" /> : <ArrowDown className="size-4" />}
      </button>
    </div>
  );
}

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <td className="min-w-0 px-1 py-1 text-xs font-medium tabular-nums wrap-anywhere @min-[64rem]:table-cell @min-[64rem]:px-2">
      <span className="mb-1 block font-normal text-muted-foreground @min-[64rem]:hidden">
        {label}
      </span>
      {children}
    </td>
  );
}

function ServiceDetails({ service }: { service: ServiceUnit }) {
  const fields = [
    ['Type', service.type],
    ['Unit file', service.unitFileState],
    ['Path', service.fragmentPath || '—'],
    ['Triggered by', service.triggeredBy],
    ['Requires', service.requires?.join(', ')],
    ['Wants', service.wants?.join(', ')],
    ['After', service.after?.join(', ')],
  ];
  return (
    <div className="min-w-0 space-y-3">
      <dl className="space-y-1.5 text-xs">
        {fields.map(
          ([label, value]) =>
            value && (
              <div key={label} className="grid gap-1 @min-[26rem]:grid-cols-[6rem_1fr]">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-mono wrap-anywhere">{value}</dd>
              </div>
            )
        )}
      </dl>
      <ServiceLogPanel serviceName={service.name} />
    </div>
  );
}

export const ServicesTable = memo(function ServicesTable({
  services,
  totalServices,
  expandedService,
  pendingAction,
  sortField,
  sortDir,
  onToggleExpanded,
  onToggleSort,
  onRunAction,
}: ServicesTableProps) {
  return (
    <div className="space-y-2">
      <p role="status" className="text-xs text-muted-foreground">
        Showing {services.length} of {totalServices} services
      </p>
      {services.length === 0 ? (
        <p className="rounded-xl border border-border bg-card px-3 py-10 text-center text-sm text-muted-foreground">
          {totalServices === 0
            ? 'No services reported by this host.'
            : 'No services match your filter.'}
        </p>
      ) : (
        <table
          aria-label="System services"
          className="grid w-full items-start gap-3 @min-[64rem]:overflow-hidden @min-[38rem]:grid-cols-2 @min-[64rem]:table @min-[64rem]:table-fixed @min-[64rem]:border-separate @min-[64rem]:border-spacing-0 @min-[64rem]:rounded-xl @min-[64rem]:border @min-[64rem]:border-border @min-[64rem]:bg-card"
        >
          <thead className="hidden bg-muted/40 text-left text-xs text-muted-foreground @min-[64rem]:table-header-group">
            <tr>
              {columns.map(({ field, label, width }) => (
                <th
                  key={label}
                  scope="col"
                  className={cn('px-2 font-medium', width)}
                  aria-sort={
                    sortField === field
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : undefined
                  }
                >
                  {field ? (
                    <button
                      type="button"
                      className="inline-flex min-h-11 min-w-11 items-center gap-1 hover:text-foreground"
                      aria-label={`Sort by ${label}`}
                      onClick={() => onToggleSort(field)}
                    >
                      {field === 'name' ? 'Service' : label} {sortIcon(sortField, sortDir, field)}
                    </button>
                  ) : (
                    label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          {services.map((svc) => {
            const expanded = expandedService === svc.name;
            const actions = [
              svc.activeState === 'active' ? 'stop' : 'start',
              'restart',
              svc.enabled ? 'disable' : 'enable',
            ] as const;
            return (
              <tbody
                key={svc.name}
                className="block min-w-0 rounded-xl border border-border bg-card @min-[64rem]:table-row-group"
              >
                <tr
                  className={cn(
                    'grid grid-cols-3 gap-y-1 p-2 @min-[64rem]:table-row @min-[64rem]:[&>td]:border-t @min-[64rem]:[&>td]:border-border',
                    expanded && 'bg-muted/20'
                  )}
                >
                  <td className="col-span-full min-w-0 @min-[64rem]:p-2">
                    <button
                      type="button"
                      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg p-1 text-left hover:bg-muted/50 focus-visible:outline-primary"
                      aria-label={`${expanded ? 'Collapse' : 'Expand'} ${svc.name} details`}
                      aria-expanded={expanded}
                      onClick={() => onToggleExpanded(expanded ? null : svc.name)}
                    >
                      <span className="min-w-0 wrap-anywhere">
                        <span className="block text-sm font-semibold">{svc.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {svc.description}
                        </span>
                      </span>
                      {expanded ? (
                        <ChevronDown className="size-4 shrink-0" />
                      ) : (
                        <ChevronRight className="size-4 shrink-0" />
                      )}
                    </button>
                  </td>
                  <td className="col-span-full px-1 pb-1 @min-[64rem]:px-2 @min-[64rem]:pb-0">
                    <Badge
                      className="max-w-full wrap-anywhere"
                      variant={statusVariant(svc.activeState)}
                    >
                      {subStateIcon(svc.subState)} {svc.activeState}
                      {svc.subState !== svc.activeState && ` (${svc.subState})`}
                    </Badge>
                  </td>
                  <Metric label="PID">{svc.mainPid || '—'}</Metric>
                  <Metric label="CPU">
                    <span
                      className={cn(
                        svc.cpuPercent > 50
                          ? 'text-destructive'
                          : svc.cpuPercent > 20 && 'text-warning'
                      )}
                    >
                      {svc.cpuPercent > 0 ? `${svc.cpuPercent.toFixed(1)}%` : '—'}
                    </span>
                  </Metric>
                  <Metric label="Memory">
                    <span
                      className={cn(
                        svc.memoryBytes > 2 * 1024 ** 3
                          ? 'text-destructive'
                          : svc.memoryBytes > 512 * 1024 ** 2 && 'text-warning'
                      )}
                    >
                      {svc.memoryBytes > 0 ? formatBytes(svc.memoryBytes) : '—'}
                    </span>
                    {svc.memoryPercent > 0 && (
                      <span className="block text-muted-foreground">{svc.memoryPercent}%</span>
                    )}
                  </Metric>
                  <Metric label="Uptime">{formatUptime(svc.uptimeSeconds)}</Metric>
                  <Metric label="Restarts">
                    {svc.restartCount > 0 ? (
                      <Badge variant={svc.restartCount > 3 ? 'destructive' : 'warning'}>
                        {svc.restartCount}
                      </Badge>
                    ) : (
                      0
                    )}
                  </Metric>
                  <Metric label="Enabled">{svc.enabled ? 'Yes' : 'No'}</Metric>
                  <td className="col-span-full mt-1 border-t border-border pt-2 @min-[64rem]:px-2 @min-[64rem]:pt-0">
                    <div className="grid grid-cols-3 gap-1">
                      {actions.map((action) => {
                        const { label, icon: Icon, color } = actionStyles[action];
                        const pending = pendingAction === `${svc.name}:${action}`;
                        return (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            key={action}
                            title={label}
                            aria-label={`${label} ${svc.name}`}
                            className={cn(
                              'h-11 min-h-11 min-w-11 gap-1 px-0 sm:min-h-11 sm:min-w-11',
                              color
                            )}
                            disabled={pendingAction !== null}
                            loading={pending}
                            onClick={() => onRunAction(svc.name, action)}
                          >
                            {!pending && (
                              <Icon aria-hidden="true" className="size-4 @max-[21rem]:hidden" />
                            )}
                            <span className="@min-[64rem]:sr-only">{label}</span>
                          </Button>
                        );
                      })}
                    </div>
                  </td>
                </tr>
                {expanded && (
                  <tr className="block border-t border-border bg-muted/20 @min-[64rem]:table-row">
                    <td
                      colSpan={columns.length}
                      className="block min-w-0 p-3 @min-[64rem]:table-cell"
                    >
                      <ServiceDetails service={svc} />
                    </td>
                  </tr>
                )}
              </tbody>
            );
          })}
        </table>
      )}
    </div>
  );
});
