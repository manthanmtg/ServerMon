'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, KeyRound, ShieldCheck } from 'lucide-react';
import { z } from 'zod';
import {
  CliApprovalLoadingFallback,
  CliApprovalShell,
  CliTokenGrantFields,
} from '@/components/settings/CliApprovalControls';
import { Button } from '@/components/ui/button';
import { CLI_TOKEN_PATTERN } from '@/lib/cli/contract';
import {
  createCliTokenInput,
  type CliPermission,
  type CreateCliTokenInput,
} from '@/lib/cli/token-settings';

interface CallbackTarget {
  url: string;
  host: string;
  port: string;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const issuedTokenResponse = z.object({
  token: z.string().regex(CLI_TOKEN_PATTERN),
});
const errorResponse = z.object({
  error: z.string(),
});

function parseCallback(raw: string | null): CallbackTarget | { error: string } {
  if (!raw) {
    return {
      error: 'Missing callback parameter. Launch this page from `servermon auth login --browser`.',
    };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: 'The callback parameter is not a valid URL.' };
  }
  if (url.protocol !== 'http:') {
    return { error: 'Refused: the callback must be a plain loopback HTTP address.' };
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    return {
      error:
        'Refused: tokens are only delivered to this machine’s loopback interface (127.0.0.1 / localhost).',
    };
  }
  if (url.username || url.password) {
    return { error: 'Refused: callback URL must not include credentials.' };
  }
  if (!url.pathname || url.pathname === '/') {
    return { error: 'Refused: the callback needs a one-time secret path.' };
  }
  return { url: raw, host: url.hostname, port: url.port || '80' };
}

type Phase = 'confirm' | 'creating' | 'delivering' | 'delivered' | 'failed';

function LinkApproval() {
  const params = useSearchParams();
  const [phase, setPhase] = useState<Phase>('confirm');
  const [failure, setFailure] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [permissions, setPermissions] = useState<CliPermission[]>(['read']);
  const [lifetimeDays, setLifetimeDays] = useState<CreateCliTokenInput['lifetimeDays']>(90);

  const target = parseCallback(params.get('callback'));

  useEffect(() => {
    if ('url' in target) {
      setName(params.get('name')?.trim() || 'cli-browser');
    }
    // Prefill once from the initial query parameters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const approve = async () => {
    if (!('url' in target)) return;
    const parsedInput = createCliTokenInput.safeParse({
      name,
      lifetimeDays,
      permissions,
    });
    if (!parsedInput.success) {
      setFailure(parsedInput.error.issues[0]?.message ?? 'Enter a valid token name.');
      return;
    }

    setFailure(null);
    setPhase('creating');
    try {
      const response = await fetch('/api/settings/cli-tokens', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parsedInput.data),
      });
      const rawBody: unknown = await response.json().catch(() => null);
      if (response.status !== 201) {
        const err = errorResponse.safeParse(rawBody);
        setPhase('failed');
        setFailure(
          err.success
            ? err.data.error
            : 'The server refused to create the token. Fix the details and retry.'
        );
        return;
      }
      const parsedToken = issuedTokenResponse.safeParse(rawBody);
      if (!parsedToken.success) {
        setPhase('failed');
        setFailure('The server returned an unexpected token response.');
        return;
      }

      setPhase('delivering');
      const delivery = await fetch(target.url, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: `token=${encodeURIComponent(parsedToken.data.token)}`,
      });
      if (!delivery.ok) {
        setPhase('failed');
        setFailure(
          'The CLI did not accept the token. Close this page and run `servermon auth login --browser` again.'
        );
        return;
      }
      setPhase('delivered');
    } catch {
      setPhase('failed');
      setFailure(
        'Could not reach the CLI. Make sure `servermon auth login --browser` is still running on this machine and retry.'
      );
    }
  };

  if ('error' in target) {
    return (
      <CliApprovalShell title="Refused" description="Browser CLI approval could not continue.">
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{target.error}</span>
        </p>
      </CliApprovalShell>
    );
  }

  return (
    <CliApprovalShell
      title="CLI browser approval"
      description="Approve a token for the ServerMon CLI on this machine."
    >
      {phase === 'delivered' ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm text-foreground">
            <CheckCircle2 aria-hidden className="h-4 w-4 text-primary shrink-0" />
            <span>Token delivered to the CLI and verified. You can close this tab.</span>
          </p>
          <p className="text-xs text-muted-foreground">
            The token was created in Settings &rarr; CLI access (
            <span className="font-mono text-foreground">{name.trim()}</span>), where you can revoke
            it at any time.
          </p>
        </div>
      ) : phase === 'failed' ? (
        <div className="space-y-3">
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
            <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{failure}</span>
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setPhase('confirm');
              setFailure(null);
            }}
          >
            Back
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span>
              The token will be sent only to{' '}
              <code className="rounded bg-muted px-1 py-0.5 text-foreground">
                {target.host}:{target.port}
              </code>{' '}
              on this machine&apos;s loopback interface — it is never displayed.
            </span>
          </p>

          <CliTokenGrantFields
            name={name}
            onNameChange={setName}
            lifetimeDays={lifetimeDays}
            onLifetimeDaysChange={setLifetimeDays}
            permissions={permissions}
            onPermissionsChange={setPermissions}
            disabled={phase !== 'confirm'}
          />

          {failure && (
            <p role="alert" className="flex items-start gap-2 text-xs text-destructive">
              <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{failure}</span>
            </p>
          )}

          <Button
            type="button"
            size="lg"
            className="w-full"
            loading={phase !== 'confirm'}
            disabled={phase !== 'confirm' || !name.trim() || !permissions.length}
            onClick={() => void approve()}
          >
            {phase === 'confirm' && <KeyRound aria-hidden className="h-4 w-4" />}
            {phase === 'confirm'
              ? 'Approve & deliver token'
              : phase === 'creating'
                ? 'Creating token…'
                : 'Delivering to CLI…'}
          </Button>
        </div>
      )}
    </CliApprovalShell>
  );
}

export default function CliLinkPage() {
  return (
    <Suspense fallback={<CliApprovalLoadingFallback />}>
      <LinkApproval />
    </Suspense>
  );
}
