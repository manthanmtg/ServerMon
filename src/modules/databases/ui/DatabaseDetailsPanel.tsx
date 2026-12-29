import { Copy, HardDrive, LoaderCircle, Logs, Power, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { ManagedDatabaseDTO } from '../types';
import { formatDatabaseDateTime } from './DatabaseOperationStatus';

export interface DatabaseDetailsPanelProps {
  database: ManagedDatabaseDTO;
  remote: boolean;
  isWorking: boolean;
  copiedConnectionId: string | null;
  operationLogs: string[];
  onCopyConnection: (value: string, databaseId?: string) => void;
}

export function DatabaseDetailsPanel({
  database,
  remote,
  isWorking,
  copiedConnectionId,
  operationLogs,
  onCopyConnection,
}: DatabaseDetailsPanelProps) {
  const activityLines = [...(database.logs ?? []), ...operationLogs];
  const latestActivity = activityLines.at(-1) ?? 'No deployment activity yet.';
  const explorerIdleTimeoutMinutes = database.explorer?.idleTimeoutMinutes ?? 30;

  return (
    <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 lg:grid-cols-[1.2fr_0.8fr]">
      <div className="space-y-3">
        <div className="rounded-lg border border-border bg-muted/25 p-3">
          <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <HardDrive className="h-3.5 w-3.5" />
            Full data path
          </div>
          <code className="break-all text-xs text-foreground">{database.dataPath}</code>
        </div>
        <div className="rounded-lg border border-border bg-muted/25 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Copy className="h-3.5 w-3.5" />
              Host-local connection string
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Copy masked connection string for ${database.name}`}
              onClick={() => onCopyConnection(database.connection.maskedUri, database.id)}
            >
              <Copy className="h-3.5 w-3.5" />
              {copiedConnectionId === database.id ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <code className="break-all text-xs text-foreground">{database.connection.maskedUri}</code>
        </div>
        <div className="rounded-lg border border-border bg-muted/25 p-3">
          <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Logs className="h-3.5 w-3.5" />
            Latest activity
          </div>
          <code className="break-all text-xs text-foreground">{latestActivity}</code>
        </div>
        {!database.managedBy && !remote && (
          <div className="rounded-lg border border-border bg-muted/25 p-3">
            <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Power className="h-3.5 w-3.5" />
              Explorer auto-stop
            </div>
            <div className="space-y-1 text-xs text-muted-foreground">
              <div>Stops after {explorerIdleTimeoutMinutes} minutes without explorer activity.</div>
              <div>Last used {formatDatabaseDateTime(database.explorer?.lastAccessedAt)}</div>
              {database.explorer?.status === 'running' && database.explorer.idleExpiresAt && (
                <div>Stops at {formatDatabaseDateTime(database.explorer?.idleExpiresAt)}</div>
              )}
            </div>
          </div>
        )}
      </div>
      <div className="space-y-2 rounded-lg border border-border bg-background p-3">
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <ShieldAlert className="h-3.5 w-3.5" />
          Security notes
        </div>
        <ul className="space-y-1.5 text-xs leading-5 text-muted-foreground">
          {database.securityNotes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </div>
      <div className="space-y-2 rounded-lg border border-border bg-background p-3 lg:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Logs className="h-3.5 w-3.5" />
            Activity
          </div>
          {isWorking && (
            <Badge variant="warning">
              <LoaderCircle className="h-3 w-3 animate-spin" />
              {database.operation?.action && database.operation.action !== 'deploy'
                ? 'Working'
                : 'Deploying'}
            </Badge>
          )}
        </div>
        <div
          aria-label={`${database.name} activity log`}
          className="max-h-40 overflow-auto rounded-md bg-muted/25 p-3 font-mono text-[11px] leading-5 text-muted-foreground"
        >
          {activityLines.length > 0 ? (
            activityLines
              .slice(-16)
              .map((line, index) => <div key={`${line}-${index}`}>{line}</div>)
          ) : (
            <div>No deployment activity yet.</div>
          )}
        </div>
      </div>
    </div>
  );
}
