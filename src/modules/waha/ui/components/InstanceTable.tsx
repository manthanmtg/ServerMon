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
      <div className="rounded-lg border border-dashed border-border p-8 text-center">
        <p className="text-sm text-muted-foreground">No WAHA instances yet.</p>
        <div className="mt-4 flex justify-center gap-2">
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
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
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
        <tbody>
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
              <tr key={row.id} className="border-t border-border">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{row.name}</span>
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
                <td className="px-4 py-3 font-mono text-xs">{row.baseUrl}</td>
                <td className="px-4 py-3 font-mono text-xs">{row.apiKeyMasked}</td>
                <td className="px-4 py-3">
                  <Badge variant={health.variant}>{health.label}</Badge>
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-2">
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
