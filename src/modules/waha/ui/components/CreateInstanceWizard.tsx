'use client';

import { useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { WahaDeploymentStatus, WahaInstanceDTO } from '@/modules/waha/types';
import { deployStatusBadge } from '../status-badges';

interface CreateInstanceWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
  /** Called when the connect path finishes naming; parent opens the connect dialog seeded with the name. */
  onRequestConnect?: (name: string) => void;
  /** Poll interval for deployment status, in ms. */
  pollIntervalMs?: number;
}

type WizardMode = 'deploy' | 'connect';
type WizardStep = 'mode' | 'identity' | 'container' | 'review' | 'progress';

// zod's flatten().fieldErrors shape from the create route: a record of
// per-field message arrays. Guarded because the body is untrusted network
// input.
function isFieldErrorDetails(value: unknown): value is Record<string, string[]> {
  if (typeof value !== 'object' || value === null) return false;
  return Object.values(value).every(
    (entry) => Array.isArray(entry) && entry.every((item) => typeof item === 'string')
  );
}

// Cold deploys pull the image (~180s) before the health poll even starts, so
// 20 polls × 2s (40s) always exhausted while the deploy was still pending.
// 90 polls ≈ 3 minutes at the default 2s interval.
export const MAX_POLLS = 90;
const DEFAULT_IMAGE = 'devlikeapro/waha:latest';

export default function CreateInstanceWizard({
  open,
  onOpenChange,
  onCompleted,
  onRequestConnect,
  pollIntervalMs = 2000,
}: CreateInstanceWizardProps) {
  const [step, setStep] = useState<WizardStep>('mode');
  const [mode, setMode] = useState<WizardMode>('deploy');
  const [name, setName] = useState('');
  const [port, setPort] = useState('3000');
  const [imageTag, setImageTag] = useState('');
  const [bindAll, setBindAll] = useState(false);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<{
    name?: string;
    port?: string;
    submit?: string;
    fields?: Record<string, string[]>;
  }>({});
  const [submitting, setSubmitting] = useState(false);
  const [instanceId, setInstanceId] = useState<string | null>(null);
  const [oneTimeKey, setOneTimeKey] = useState<string | null>(null);
  const [deployStatus, setDeployStatus] = useState<WahaDeploymentStatus>('pending');
  const [deployError, setDeployError] = useState<string | null>(null);
  // Set when the polled instance disappears from the list: it was deleted
  // while the wizard was watching it, so polling must stop with a distinct
  // message instead of spinning to the cap.
  const [instanceDeleted, setInstanceDeleted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const runIdRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetWizard = () => {
    runIdRef.current += 1;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setStep('mode');
    setMode('deploy');
    setName('');
    setPort('3000');
    setImageTag('');
    setBindAll(false);
    setNotes('');
    setErrors({});
    setSubmitting(false);
    setInstanceId(null);
    setOneTimeKey(null);
    setDeployStatus('pending');
    setDeployError(null);
    setInstanceDeleted(false);
    setCopied(false);
    setCopyError(false);
  };

  useEffect(() => {
    if (!open) resetWizard();
  }, [open]);

  useEffect(
    () => () => {
      runIdRef.current += 1;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    },
    []
  );

  const startPolling = (deployedId: string) => {
    const runId = runIdRef.current;
    let polls = 0;
    let completed = false;

    const tick = async () => {
      if (runId !== runIdRef.current || completed) return;
      polls += 1;
      try {
        const res = await resilientFetch('/api/modules/waha/instances', { cache: 'no-store' });
        const data = await safeJson<{ instances?: WahaInstanceDTO[] }>(res);
        if (runId !== runIdRef.current || completed) return;
        const found = data?.instances?.find((item) => item.id === deployedId);
        const status = found?.deployment?.status;
        if (status) setDeployStatus(status);
        if (status === 'running') {
          completed = true;
          onCompleted();
          return;
        }
        if (status === 'failed') {
          completed = true;
          setDeployError(found?.lastError ?? null);
          onCompleted();
          return;
        }
        // Only a well-formed list that no longer contains the instance counts
        // as deleted; an unparseable/failed response keeps polling.
        if (!found && Array.isArray(data?.instances)) {
          completed = true;
          setInstanceDeleted(true);
          onCompleted();
          return;
        }
      } catch {
        // keep polling on transient errors
      }
      if (runId !== runIdRef.current || completed) return;
      if (polls >= MAX_POLLS) {
        completed = true;
        setDeployError(
          'Deployment is still pending. Check the instance list for the latest status.'
        );
        onCompleted();
        return;
      }
      pollTimerRef.current = setTimeout(() => {
        void tick();
      }, pollIntervalMs);
    };

    void tick();
  };

  const submitDeploy = async () => {
    if (submitting) return;
    setSubmitting(true);
    setErrors({});
    let createdId: string | null = null;
    try {
      const createRes = await resilientFetch('/api/modules/waha/instances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'deploy',
          name: name.trim(),
          port: Number(port),
          bindAll,
          imageTag: imageTag.trim() || undefined,
          notes: notes.trim(),
        }),
      });
      const created = await safeJson<{
        instance?: { id?: string; apiKey?: string };
        error?: string;
        details?: unknown;
      }>(createRes);
      const newId = created?.instance?.id;
      if (!createRes.ok || !newId) {
        setErrors({
          submit: created?.error ?? 'Failed to create the instance record.',
          ...(isFieldErrorDetails(created?.details) ? { fields: created.details } : {}),
        });
        return;
      }
      createdId = newId;
      setInstanceId(newId);
      setOneTimeKey(created?.instance?.apiKey ?? null);
      setDeployStatus('pending');
      setStep('progress');

      const deployRes = await resilientFetch(`/api/modules/waha/instances/${newId}/deploy`, {
        method: 'POST',
      });
      if (!deployRes.ok) {
        const deployError = await safeJson<{ error?: string }>(deployRes);
        setDeployError(deployError?.error ?? 'Failed to start the container deployment.');
        onCompleted();
        return;
      }
      runIdRef.current += 1;
      startPolling(newId);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to create and deploy the instance.';
      if (createdId) {
        // Creation succeeded but deployment failed to start: signal on the progress
        // screen instead of leaving the wizard polling silently.
        setDeployError(message);
        onCompleted();
      } else {
        setErrors({ submit: message });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const submitConnect = () => {
    if (onRequestConnect) {
      onRequestConnect(name.trim());
    }
    onOpenChange(false);
  };

  const goIdentity = (nextMode: WizardMode) => {
    setMode(nextMode);
    setStep('identity');
  };

  const nextFromIdentity = () => {
    if (!name.trim()) {
      setErrors({ name: 'Instance name is required' });
      return;
    }
    setErrors({});
    setStep(mode === 'deploy' ? 'container' : 'review');
  };

  const nextFromContainer = () => {
    const portNumber = Number(port);
    if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      setErrors({ port: 'Enter a port between 1 and 65535' });
      return;
    }
    setErrors({});
    setStep('review');
  };

  const copyKey = async () => {
    if (!oneTimeKey) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(oneTimeKey);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  };

  const badge = deployStatusBadge(deployStatus);

  const titles: Record<WizardStep, string> = {
    mode: 'Add a WAHA instance',
    identity: mode === 'deploy' ? 'Deploy new container' : 'Connect existing instance',
    container: 'Container settings',
    review: mode === 'deploy' ? 'Review and deploy' : 'Connect existing instance',
    progress: 'Deployment in progress',
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      // The one-time API key is shown only on the progress step and is lost
      // forever if the wizard resets, so closing via Escape/overlay/close is
      // disabled there. The explicit Close button below still works.
      dismissible={step !== 'progress'}
      title={titles[step]}
      size="md"
      footer={
        step === 'mode' ? null : step === 'progress' ? (
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        ) : step === 'identity' ? (
          <>
            <Button variant="outline" onClick={() => setStep('mode')}>
              Back
            </Button>
            <Button onClick={nextFromIdentity}>Next</Button>
          </>
        ) : step === 'container' ? (
          <>
            <Button variant="outline" onClick={() => setStep('identity')}>
              Back
            </Button>
            <Button onClick={nextFromContainer}>Next</Button>
          </>
        ) : step === 'review' && mode === 'deploy' ? (
          <>
            <Button variant="outline" onClick={() => setStep('container')}>
              Back
            </Button>
            <Button onClick={submitDeploy} loading={submitting}>
              Create &amp; deploy
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={() => setStep('identity')}>
              Back
            </Button>
            <Button onClick={submitConnect}>Create instance</Button>
          </>
        )
      }
    >
      {step === 'mode' && (
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => goIdentity('deploy')}
            className="min-h-[44px] w-full rounded-lg border border-border bg-card p-4 text-left transition-colors hover:bg-accent"
          >
            <span className="block text-sm font-medium text-foreground">Deploy new container</span>
            <span className="mt-1 block text-xs text-muted-foreground">
              ServerMon creates and manages a Docker container running WAHA.
            </span>
          </button>
          <button
            type="button"
            onClick={() => goIdentity('connect')}
            className="min-h-[44px] w-full rounded-lg border border-border bg-card p-4 text-left transition-colors hover:bg-accent"
          >
            <span className="block text-sm font-medium text-foreground">Connect existing</span>
            <span className="mt-1 block text-xs text-muted-foreground">
              Point ServerMon at a WAHA server that is already running.
            </span>
          </button>
        </div>
      )}

      {step === 'identity' && (
        <div className="space-y-4">
          <Input
            label="Instance name"
            placeholder="Primary"
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={errors.name}
          />
          {mode === 'connect' && (
            <p className="text-xs text-muted-foreground">
              After naming the instance you&apos;ll enter the base URL and API key in the connect
              dialog.
            </p>
          )}
        </div>
      )}

      {step === 'container' && (
        <div className="space-y-4">
          <Input
            label="Host port"
            type="number"
            min={1}
            max={65535}
            value={port}
            onChange={(event) => setPort(event.target.value)}
            error={errors.port}
          />
          <Input
            label="Image tag (optional)"
            // The field is a TAG only (e.g. latest); a full image ref with a
            // slash or colon is rejected by the deploy schema.
            placeholder="latest"
            value={imageTag}
            onChange={(event) => setImageTag(event.target.value)}
          />
          <label
            htmlFor="waha-bind-all"
            className="flex min-h-[44px] items-center gap-2 text-sm text-foreground"
          >
            <input
              id="waha-bind-all"
              type="checkbox"
              checked={bindAll}
              onChange={(event) => setBindAll(event.target.checked)}
              className="h-4 w-4 cursor-pointer accent-current"
            />
            Bind on all interfaces (allow LAN access)
          </label>
          <Input
            label="Notes (optional)"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            The container data directory uses SERVERMON_WAHA_ROOT and an API key is generated for
            you.
          </p>
        </div>
      )}

      {step === 'review' && mode === 'deploy' && (
        <div className="space-y-2 text-sm">
          {errors.submit && (
            <p role="alert" className="text-xs text-destructive">
              {errors.submit}
            </p>
          )}
          {errors.fields &&
            Object.entries(errors.fields).map(([field, messages]) => (
              <p key={field} role="alert" className="text-xs text-destructive">
                {field}: {messages.join(', ')}
              </p>
            ))}
          <div className="flex justify-between border-b border-border pb-2">
            <span className="text-muted-foreground">Mode</span>
            <span>Deploy new container</span>
          </div>
          <div className="flex justify-between border-b border-border pb-2">
            <span className="text-muted-foreground">Name</span>
            <span>{name.trim()}</span>
          </div>
          <div className="flex justify-between border-b border-border pb-2">
            <span className="text-muted-foreground">Host port</span>
            <span className="font-mono">{port}</span>
          </div>
          <div className="flex justify-between border-b border-border pb-2">
            <span className="text-muted-foreground">Bind address</span>
            <span className="font-mono">{bindAll ? '0.0.0.0' : '127.0.0.1'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Image</span>
            <span className="font-mono">{imageTag.trim() || DEFAULT_IMAGE}</span>
          </div>
        </div>
      )}

      {step === 'review' && mode === 'connect' && (
        <p className="text-sm text-muted-foreground">
          Connect existing instance — you&apos;ll enter the base URL and API key next.
        </p>
      )}

      {step === 'progress' && (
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
      )}
    </Dialog>
  );
}
