'use client';

import { useState } from 'react';
import { Waves, ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

export type Setup = {
  users: string[];
  client: string;
  hub?: string;
  issue?: string;
};
export type GatewayStatus = {
  guided?: boolean;
  client: string;
  hub?: string;
  gateway?: { nonce: string; expected: string } | null;
};

export async function verifyGateway(state: GatewayStatus) {
  if (!state.guided) return true;
  if (!state.gateway) return false;
  try {
    const response = await fetch(state.client + '/verify/' + state.gateway.nonce, {
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(6000),
    });
    return response.ok && (await response.text()) === state.gateway.expected;
  } catch {
    return false;
  }
}

export function GatewayStep({ state, checking }: { state: GatewayStatus; checking: boolean }) {
  return (
    <section className="space-y-3 rounded-xl border bg-card p-5" role="status">
      <h2 className="font-semibold">
        {!state.gateway
          ? 'Gateway unavailable'
          : checking
            ? 'Checking the workspace address…'
            : 'Connect the workspace address'}
      </h2>
      {!state.gateway ? (
        <p>Check port 8919 and the ServerMon service on this host.</p>
      ) : (
        <>
          <p className="break-all font-mono text-sm">{state.client}</p>
          {!checking &&
            (state.hub ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Approve this address once on your Fleet hub. Return here after approval. ServerMon
                  checks the connection automatically.
                </p>
                <a
                  className="inline-flex items-center gap-2 text-sm font-medium text-primary underline underline-offset-4"
                  href={state.hub}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Approve in Fleet <ArrowUpRight size={16} />
                </a>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                No Fleet hub detected. Route this HTTPS address to 127.0.0.1:8919 on this host with
                WebSockets and the original Host header. ServerMon will detect it automatically.
              </p>
            ))}
        </>
      )}
    </section>
  );
}

export function OrcaSetup({
  setup,
  busy,
  error,
  install,
  retry,
}: {
  setup: Setup;
  busy: boolean;
  error: string;
  install: (user: string, boot: boolean, rootConfirmed?: true) => void;
  retry: () => void;
}) {
  const [user, choose] = useState(
    setup.users.length === 1 && setup.users[0] !== 'root' ? setup.users[0] : ''
  );
  const [rootConfirmed, confirmRoot] = useState(false);
  const [boot, setBoot] = useState(true);
  return (
    <section className="mx-auto max-w-xl space-y-5 rounded-xl border bg-card p-6">
      <div className="flex items-center gap-3">
        <Waves className="text-primary" />
        <h2 className="text-xl font-semibold">Set up Orca</h2>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {setup.issue ? (
        <>
          <p role="status" className="text-sm">
            {setup.issue}
          </p>
          <Button onClick={retry}>Check again</Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            ServerMon will install missing Linux packages and start Orca. Your current administrator
            login will own this workspace.
          </p>
          <div className="space-y-2">
            <label htmlFor="orca-user" className="text-sm font-medium">
              Linux account
            </label>
            <select
              id="orca-user"
              className="block h-10 w-full rounded-md border bg-background px-3 text-sm"
              disabled={busy}
              value={user}
              onChange={(e) => {
                choose(e.target.value);
                confirmRoot(false);
              }}
            >
              <option value="" disabled>
                Choose an account
              </option>
              {setup.users.map((name) => (
                <option value={name} key={name}>
                  {name}
                  {name === 'servermon-orca'
                    ? ' (dedicated)'
                    : name === 'root'
                      ? ' (full system access)'
                      : ''}
                </option>
              ))}
            </select>
            {user === 'root' ? (
              <div className="space-y-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <p>
                  <strong>Full system access.</strong> Orca will use /root. Agents and paired
                  browsers can read secrets, change system files and run commands as root on this
                  host.
                </p>
                <label className="flex items-start gap-2 font-medium">
                  <input
                    className="mt-1"
                    type="checkbox"
                    checked={rootConfirmed}
                    disabled={busy}
                    onChange={(e) => confirmRoot(e.target.checked)}
                  />
                  I understand and want to run Orca as root
                </label>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {user === 'servermon-orca'
                  ? 'This is a separate home. Your existing developer histories will be unavailable.'
                  : 'Choose your development account to use its projects and agent histories.'}{' '}
                A paired browser can run commands and access files as this account.
              </p>
            )}
            {setup.users.length === 1 && user === 'servermon-orca' && (
              <details className="text-sm">
                <summary className="cursor-pointer">Use my existing account</summary>
                <p className="mt-2">
                  Have the host administrator approve your Linux username in the root-owned file
                  /etc/servermon/orca-users, one account per line, then reload this page before
                  installing.
                </p>
              </details>
            )}
            {!setup.users.includes('root') && (
              <details className="text-sm">
                <summary className="cursor-pointer">Why is root unavailable?</summary>
                <p className="mt-2">
                  Update ServerMon using the Linux installer. If ServerMon runs unprivileged, a host
                  administrator must explicitly delegate full system access by adding{' '}
                  <code>root:full-access</code> to the root-owned{' '}
                  <code>/etc/servermon/orca-users</code> file. Reload before installing.
                </p>
              </details>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={boot}
              disabled={busy}
              onChange={(e) => setBoot(e.target.checked)}
            />
            Start on boot and keep the user service running after logout
          </label>
          <div className="border-t pt-3 text-sm">
            <p className="break-all font-mono">{setup.client}</p>
            <p className="mt-1 text-muted-foreground">
              {setup.hub
                ? 'Next, approve this address in Fleet and pair your browser.'
                : 'You’ll need an HTTPS proxy for this address to pair your browser.'}
            </p>
          </div>
          <Button
            disabled={busy || !setup.users.includes(user) || (user === 'root' && !rootConfirmed)}
            onClick={() => (user === 'root' ? install(user, boot, true) : install(user, boot))}
          >
            {busy ? 'Starting setup…' : 'Install & start Orca'}
          </Button>
        </>
      )}
    </section>
  );
}
