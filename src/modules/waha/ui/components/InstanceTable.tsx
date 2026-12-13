'use client';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { WahaInstanceDTO } from '@/modules/waha/types';
import { deployStatusBadge } from '../status-badges';

interface InstanceTableProps {
  instances: WahaInstanceDTO[];
  loading: boolean;
  onSessions: (instance: WahaInstanceDTO) => void;
  onEdit: (instance: WahaInstanceDTO) => void;
  onDelete: (instance: WahaInstanceDTO) => void;
  onToggleEnabled: (instance: WahaInstanceDTO) => void;
  onOpenDashboard: (instance: WahaInstanceDTO) => void;
  onCreate: () => void;
  onDeployWizard: () => void;
  /** Re-queue a managed deployment for a pending/failed row (optional). */
  onDeploy?: (instance: WahaInstanceDTO) => void;
  /** Load failure message; when set, replaces the list with a retryable alert. */
  error?: string | null;
  onRetry?: () => void;
}

function healthBadge(instance: WahaInstanceDTO): {
  label: string;
  variant: 'success' | 'warning' | 'destructive' | 'secondary';
} {
  if (instance.lastHealthy === true) return { label: 'Healthy', variant: 'success' };
  if (instance.lastHealthy === false) return { label: 'Unreachable', variant: 'destructive' };
  return { label: 'Unknown', variant: 'secondary' };
}

export default function InstanceTable({
  instances,
  loading,
  onSessions,
  onEdit,
  onDelete,
  onToggleEnabled,
  onOpenDashboard,
  onCreate,
  onDeployWizard,
  onDeploy,
  error,
  onRetry,
}: InstanceTableProps) {
  if (error) {
    return (
      <div
        role="alert"
        data-testid="instances-error"
        className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive"
      >
        <p>{error}</p>
        {onRetry && (
          <Button size="sm" variant="outline" className="mt-3" onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
    );
  }
  if (loading) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="instances-loading">
        Loading instances…
      </p>
    );
  }
  if (instances.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border p-6 text-center sm:p-8">
        <p className="text-sm text-muted-foreground">No WAHA instances yet.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button size="sm" onClick={onCreate}>
            Connect existing
          </Button>
          <Button size="sm" variant="outline" onClick={onDeployWizard}>
            Deploy new container
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-border lg:overflow-x-auto">
      <table aria-label="WAHA instances" className="w-full text-sm max-lg:block">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground max-lg:sr-only">
          <tr>
            <th scope="col" className="px-4 py-3">
              Instance
            </th>
            <th scope="col" className="px-4 py-3">
              URL
            </th>
            <th scope="col" className="px-4 py-3">
              Key
            </th>
            <th scope="col" className="px-4 py-3">
              Health
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody className="max-lg:block max-lg:divide-y max-lg:divide-border">
          {instances.map((row) => {
            const health = healthBadge(row);
            const deployBadge = deployStatusBadge(row.deployment?.status);
            // A stuck (pending) or failed managed deploy currently forces the
            // admin into the data-destroying Delete flow; surface a Deploy
            // retry action so the deploy route can be re-run instead.
            const canRetryDeploy =
              Boolean(onDeploy) &&
              Boolean(row.deployment?.managed) &&
              (row.deployment?.status === 'pending' || row.deployment?.status === 'failed');
            return (
              <tr
                key={row.id}
                className="border-t border-border max-lg:grid max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:items-start max-lg:gap-x-3 max-lg:gap-y-2 max-lg:border-t-0 max-lg:p-4 max-lg:[&>td]:p-0"
              >
                <td className="px-4 py-3 max-lg:col-start-1 max-lg:row-start-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium break-words">{row.name}</span>
                    {row.deployment?.managed ? (
                      <Badge variant="default">Managed</Badge>
                    ) : (
                      <Badge variant="outline">Connected</Badge>
                    )}
                    {!row.enabled && <Badge variant="warning">Disabled</Badge>}
                    {(row.deployment?.status === 'pending' ||
                      row.deployment?.status === 'deploying' ||
                      row.deployment?.status === 'failed') && (
                      <Badge variant={deployBadge.variant}>{deployBadge.label}</Badge>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3 font-mono text-xs max-lg:col-span-full max-lg:row-start-2 max-lg:text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className="mr-2 font-sans text-[11px] font-medium uppercase tracking-wide text-muted-foreground lg:hidden"
                  >
                    URL
                  </span>
                  <span className="break-all">{row.baseUrl}</span>
                </td>
                <td className="px-4 py-3 font-mono text-xs max-lg:col-span-full max-lg:row-start-3 max-lg:text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className="mr-2 font-sans text-[11px] font-medium uppercase tracking-wide text-muted-foreground lg:hidden"
                  >
                    Key
                  </span>
                  <span className="break-all">{row.apiKeyMasked}</span>
                </td>
                <td className="px-4 py-3 max-lg:col-start-2 max-lg:row-start-1 max-lg:justify-self-end">
                  <Badge variant={health.variant}>{health.label}</Badge>
                </td>
                <td className="px-4 py-3 max-lg:col-span-full max-lg:row-start-4">
                  <div className="flex flex-wrap justify-start gap-2 max-lg:border-t max-lg:border-border/60 max-lg:pt-2 lg:justify-end">
                    {canRetryDeploy && onDeploy && (
                      <Button size="sm" variant="outline" onClick={() => onDeploy(row)}>
                        Deploy
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => onSessions(row)}>
                      Sessions
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => onOpenDashboard(row)}>
                      Dashboard
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onToggleEnabled(row)}>
                      {row.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onEdit(row)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => onDelete(row)}>
                      Delete
                    </Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
