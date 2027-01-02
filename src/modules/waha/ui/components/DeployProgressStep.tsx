'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { WahaDeploymentStatus } from '@/modules/waha/types';
import { deployStatusBadge } from '../status-badges';

export interface DeployProgressStepProps {
  instanceId: string | null;
  oneTimeKey: string | null;
  deployStatus: WahaDeploymentStatus;
  deployError: string | null;
  instanceDeleted: boolean;
}

export default function DeployProgressStep({
  instanceId,
  oneTimeKey,
  deployStatus,
  deployError,
  instanceDeleted,
}: DeployProgressStepProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const badge = deployStatusBadge(deployStatus);

  const copyKey = async () => {
    if (!oneTimeKey) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(oneTimeKey);
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        {instanceDeleted ? (
          <Badge variant="destructive">Instance was deleted</Badge>
        ) : (
          <Badge variant={badge.variant}>{badge.label}</Badge>
        )}
        {instanceId && (
          <span className="text-xs text-muted-foreground font-mono">{instanceId}</span>
        )}
      </div>
      {deployError && (
        <p
          role="alert"
          className="rounded-lg border border-border bg-muted/50 p-3 text-xs text-muted-foreground"
        >
          {deployError}
        </p>
      )}
      {oneTimeKey && (
        <div className="rounded-lg border border-border bg-muted/50 p-3">
          <p className="text-xs font-medium text-foreground">
            One-time API key — copy it now, it won&apos;t be shown again
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all font-mono text-xs text-foreground">
              {oneTimeKey}
            </code>
            <Button size="sm" variant="outline" onClick={() => void copyKey()}>
              {copied ? 'Copied' : copyError ? 'Copy failed' : 'Copy key'}
            </Button>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Polling the deployment status. This usually takes under a minute.
      </p>
    </div>
  );
}
