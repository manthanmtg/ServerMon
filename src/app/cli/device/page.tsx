'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, KeyRound, ShieldOff } from 'lucide-react';
import { z } from 'zod';
import {
  CliApprovalLoadingFallback,
  CliApprovalShell,
  CliTokenGrantFields,
} from '@/components/settings/CliApprovalControls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  CLI_USER_CODE_PATTERN,
  approveCliDeviceInput,
  cliDeviceLoginMetadata,
  denyCliDeviceInput,
  type CliPermission,
  type CreateCliTokenInput,
} from '@/lib/cli/token-settings';

const deviceResponse = z.object({
  metadata: cliDeviceLoginMetadata,
});
const errorResponse = z.object({
  error: z.string(),
});

type Phase = 'enter' | 'working' | 'approved' | 'denied';

function DeviceApproval() {
  const params = useSearchParams();
  const [phase, setPhase] = useState<Phase>('enter');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [permissions, setPermissions] = useState<CliPermission[]>(['read']);
  const [lifetimeDays, setLifetimeDays] = useState<CreateCliTokenInput['lifetimeDays']>(90);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const prefilledCode = (params.get('code') ?? '').toUpperCase().trim();
    if (CLI_USER_CODE_PATTERN.test(prefilledCode)) {
      setCode(prefilledCode);
    }
    const suggestedName = params.get('name')?.trim();
    if (suggestedName) {
      setName(suggestedName);
    }
    // Prefill once from the URL query string.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const codeValid = CLI_USER_CODE_PATTERN.test(code.trim().toUpperCase());
  const nameValid = name.trim().length > 0 && permissions.length > 0;

  const submitAction = async (action: 'approve' | 'deny') => {
    setFailure(null);
    const payload =
      action === 'approve'
        ? approveCliDeviceInput.safeParse({
            userCode: code,
            name,
            lifetimeDays,
            permissions,
          })
        : denyCliDeviceInput.safeParse({ userCode: code });

    if (!payload.success) {
      setFailure(payload.error.issues[0]?.message ?? 'Check the code and token details.');
      return;
    }

    setPhase('working');
    try {
      const response = await fetch(`/api/settings/cli-device/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload.data),
      });
      const rawBody: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const err = errorResponse.safeParse(rawBody);
        setPhase('enter');
        setFailure(err.success ? err.data.error : 'The request failed. Check the code and retry.');
        return;
      }
      const parsed = deviceResponse.safeParse(rawBody);
      if (!parsed.success) {
        setPhase('enter');
        setFailure('Received an unexpected server response.');
        return;
      }
      setPhase(action === 'deny' ? 'denied' : 'approved');
    } catch {
      setPhase('enter');
      setFailure('Network error while contacting the server.');
    }
  };

  if (phase === 'approved') {
    return (
      <CliApprovalShell
        title="CLI device login"
        description="Approve a ServerMon CLI running on another machine."
      >
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm text-foreground">
            <CheckCircle2 aria-hidden className="h-4 w-4 text-primary shrink-0" />
            <span>Approved. The CLI picks up its token on the next poll — check its terminal.</span>
          </p>
          <p className="text-xs text-muted-foreground">
            Token <span className="font-mono text-foreground">{name.trim()}</span> was created in
            Settings &rarr; CLI access, where you can revoke it at any time.
          </p>
        </div>
      </CliApprovalShell>
    );
  }

  if (phase === 'denied') {
    return (
      <CliApprovalShell
        title="CLI device login"
        description="Approve a ServerMon CLI running on another machine."
      >
        <p className="flex items-center gap-2 text-sm text-foreground">
          <ShieldOff aria-hidden className="h-4 w-4 text-destructive shrink-0" />
          <span>Denied. The CLI has been told to stop; no token was created.</span>
        </p>
      </CliApprovalShell>
    );
  }

  return (
    <CliApprovalShell
      title="CLI device login"
      description="Approve a ServerMon CLI running on another machine."
    >
      <div className="space-y-4">
        <Input
          label="Device code"
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          maxLength={7}
          placeholder="ABC-123"
          disabled={phase !== 'enter'}
          className="font-mono tracking-widest uppercase"
        />

        <CliTokenGrantFields
          name={name}
          onNameChange={setName}
          lifetimeDays={lifetimeDays}
          onLifetimeDaysChange={setLifetimeDays}
          permissions={permissions}
          onPermissionsChange={setPermissions}
          disabled={phase !== 'enter'}
          namePlaceholder="e.g. prod-ssh-box"
        />

        {failure && (
          <p role="alert" className="flex items-start gap-2 text-xs text-destructive">
            <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{failure}</span>
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="lg"
            className="flex-1"
            loading={phase === 'working'}
            disabled={phase !== 'enter' || !codeValid || !nameValid}
            onClick={() => void submitAction('approve')}
          >
            {phase === 'enter' && <KeyRound aria-hidden className="h-4 w-4" />}
            {phase === 'working' ? 'Working…' : 'Approve & mint token'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={phase !== 'enter' || !codeValid}
            onClick={() => void submitAction('deny')}
          >
            <ShieldOff aria-hidden className="h-4 w-4" />
            Deny
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">
          Only approve codes you requested yourself with{' '}
          <code className="rounded bg-muted px-1 py-0.5 text-foreground">
            servermon auth login --device
          </code>
          . The token is delivered encrypted to the CLI and never shown on this page.
        </p>
      </div>
    </CliApprovalShell>
  );
}

export default function CliDevicePage() {
  return (
    <Suspense fallback={<CliApprovalLoadingFallback />}>
      <DeviceApproval />
    </Suspense>
  );
}
