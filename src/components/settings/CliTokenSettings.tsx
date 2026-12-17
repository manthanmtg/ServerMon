'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Info, KeyRound } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/input';
import { z } from 'zod';
import { CLI_TOKEN_PATTERN } from '@/lib/cli/contract';
import {
  CLI_PERMISSIONS,
  cliTokenList,
  cliTokenMetadata,
  createCliTokenInput,
  type ChangeCliTokenInput,
  type CliPermission,
  type CliTokenMetadata,
  type CreateCliTokenInput,
} from '@/lib/cli/token-settings';

const endpoint = '/api/settings/cli-tokens';
const permissionLabels = { read: 'Read', write: 'Write', execute: 'Execute' } as const;
const tokenResponse = z.object({
  metadata: cliTokenMetadata,
  token: z.string().regex(CLI_TOKEN_PATTERN),
});
const mutationResponse = z.union([
  tokenResponse,
  z.object({ metadata: cliTokenMetadata }),
  z.object({ removed: z.string() }),
]);
const problemResponse = z.object({ error: z.string() });
const badges = {
  active: { variant: 'success', label: 'Active' },
  expired: { variant: 'warning', label: 'Expired' },
  revoked: { variant: 'secondary', label: 'Revoked' },
} as const;
const actionLabels = {
  'link-account': 'Link to my account',
  'approve-databases': 'Approve database operations',
  rotate: 'Rotate token',
  revoke: 'Revoke token',
  remove: 'Remove token',
};
const actionMessages = {
  'link-account':
    'Only link a token you control. Anyone with this token can use your database access within its existing permissions. Sensitive actions are allowed until 15 minutes after your last sign-in. The token and expiration stay the same.',
  'approve-databases':
    'Allow sensitive database actions within this token’s permissions until 15 minutes after your last sign-in. Only approve tokens you control.',
  rotate:
    'This will issue a replacement. Any clients using the current token will need to sign in again.',
  revoke: 'Clients using this token will lose access immediately.',
  remove: 'This will remove the token record from Settings.',
};

type TokenList = z.infer<typeof cliTokenList>;
type IssuedToken = z.infer<typeof tokenResponse>;
type ChangeAction = ChangeCliTokenInput['action'];

const installInfoSchema = z.object({
  version: z.string(),
  installCommand: z.string(),
  bundleSha256: z.string().nullable().optional(),
});
type InstallInfo = z.infer<typeof installInfoSchema>;

interface CommandSection {
  title: string;
  commands: string[];
}

function cliHelpSections(info: InstallInfo | null, origin: string): CommandSection[] {
  const install =
    info?.installCommand ?? `curl -fsSL ${origin}/cli/install.sh | sh -s -- ${origin}`;
  return [
    {
      title: `Install (client v${info?.version ?? ''})`.trim(),
      commands: [
        install,
        `servermon auth login --browser --server ${origin}`,
        `servermon auth login --device --server ${origin}`,
        `servermon auth login --server ${origin} --token-stdin`,
        'servermon auth status',
      ],
    },
    {
      title: 'Use it',
      commands: [
        'servermon modules',
        'servermon describe apps deploy',
        'servermon run apps deploy <slug> -y',
      ],
    },
    {
      title: 'ServerMon updates',
      commands: [
        'servermon updates status',
        'servermon updates start app --yes',
        'servermon updates wait <run-id>',
        'servermon updates schedule set app --time 03:00 --timezone UTC --yes',
      ],
    },
    {
      title: 'Update CLI client',
      commands: ['servermon update-self', 'servermon --version'],
    },
    {
      title: 'Uninstall',
      commands: ['rm ~/.local/bin/servermon && rm -rf ~/.local/share/servermon'],
    },
  ];
}

function CommandRow({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-2">
      <code className="flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs">{text}</code>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Copy command: ${text}`}
        className="h-8 w-8 shrink-0"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 2000);
            },
            () => setCopied(false)
          );
        }}
      >
        {copied ? (
          <Check aria-hidden className="h-4 w-4" />
        ) : (
          <Copy aria-hidden className="h-4 w-4" />
        )}
      </Button>
    </div>
  );
}

function CliHelpModal({
  info,
  origin,
  open,
  onOpenChange,
}: {
  info: InstallInfo | null;
  origin: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Install and use the CLI"
      description={
        <>
          The client is served by this instance — nothing external is involved
          {info?.bundleSha256 ? ` (sha256 ${info.bundleSha256.slice(0, 16)}…)` : ''}. Node 20+ is
          the only requirement on your machine.
        </>
      }
      size="md"
      contentClassName="max-h-[80dvh] overflow-y-auto"
    >
      <div className="space-y-4">
        {cliHelpSections(info, origin).map((section) => (
          <div key={section.title} className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {section.title}
            </p>
            {section.commands.map((text) => (
              <CommandRow key={text} text={text} />
            ))}
          </div>
        ))}
        <p className="border-t border-border pt-3 text-xs text-muted-foreground">
          Create a token here first — every CLI action declares read, write, or execute and the
          server rejects anything the token lacks. Execute authorizes host work including starting
          ServerMon app/agent updates, reading update logs, configuring daily auto-update schedules,
          rebooting the host, and running scripts or app deployments. Actions that trigger host work
          need <code>-y</code> / <code>--yes</code>. Full guide: <code>docs/cli.md</code> in the
          repository.
        </p>
      </div>
    </Dialog>
  );
}

async function fetchList(signal?: AbortSignal): Promise<TokenList | null> {
  const response = await fetch(endpoint, { cache: 'no-store', signal });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error('Could not load CLI tokens.');
  const result = cliTokenList.safeParse(await response.json());
  if (!result.success) throw new Error('Could not load CLI tokens.');
  return result.data;
}

async function changeToken(
  method: 'POST' | 'PATCH',
  body: CreateCliTokenInput | ChangeCliTokenInput
) {
  const response = await fetch(endpoint, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const problem = problemResponse.safeParse(data);
    throw new Error(problem.success ? problem.data.error : 'Could not save the token change.');
  }
  const result = mutationResponse.safeParse(data);
  if (!result.success) throw new Error('Could not read the token change. Reload the list.');
  return result.data;
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso));
}

export default function CliTokenSettings() {
  const [list, setList] = useState<TokenList | null>(null);
  const [name, setName] = useState('');
  const [lifetimeDays, setLifetimeDays] = useState<CreateCliTokenInput['lifetimeDays']>(30);
  const [permissions, setPermissions] = useState<CliPermission[]>(['read']);
  const [issued, setIssued] = useState<IssuedToken | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [installInfo, setInstallInfo] = useState<InstallInfo | null>(null);
  const [pending, setPending] = useState<{ action: ChangeAction; row: CliTokenMetadata } | null>(
    null
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchList(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setList(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Could not load CLI tokens.');
      });
    return () => controller.abort();
  }, []);

  function clearIssued() {
    setIssued(null);
    setCopyStatus('');
  }

  function openHelp() {
    setHelpOpen(true);
    if (installInfo) return;
    // The install metadata endpoint is public; failure degrades to origin-only commands.
    void fetch('/api/cli/install-info', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        const parsed = installInfoSchema.safeParse(
          body && typeof body === 'object' ? (body as { data?: unknown }).data : null
        );
        if (parsed.success) setInstallInfo(parsed.data);
      })
      .catch(() => undefined);
  }

  async function refresh() {
    setBusy(true);
    setError('');
    try {
      setList(await fetchList());
    } catch {
      setError('Could not load CLI tokens.');
    } finally {
      setBusy(false);
    }
  }

  async function applyChange(
    method: 'POST' | 'PATCH',
    input: CreateCliTokenInput | ChangeCliTokenInput
  ) {
    setBusy(true);
    setError('');
    try {
      const result = await changeToken(method, input);
      setList((current) => {
        if (!current) return current;
        if ('removed' in result) {
          return {
            ...current,
            tokens: current.tokens.filter((entry) => entry.id !== result.removed),
          };
        }
        const row = result.metadata;
        const exists = current.tokens.some((entry) => entry.id === row.id);
        return {
          ...current,
          tokens: exists
            ? current.tokens.map((entry) => (entry.id === row.id ? row : entry))
            : [row, ...current.tokens],
        };
      });
      if ('token' in result) {
        setIssued(result);
        setCopyStatus('');
      } else if (
        issued &&
        ('removed' in result ? result.removed : result.metadata.id) === issued.metadata.id
      ) {
        clearIssued();
      }
      if (method === 'POST') {
        setName('');
        setPermissions(['read']);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the token change.');
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = createCliTokenInput.safeParse({
      name,
      lifetimeDays,
      permissions,
    });
    if (!input.success) {
      setError(input.error.issues[0]?.message ?? 'Enter a token name.');
      return;
    }
    void applyChange('POST', input.data);
  }

  async function copyToken() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setCopyStatus('Copied.');
    } catch {
      setCopyStatus('Select the token and copy it manually.');
    }
  }

  if (!list && !error) return null;

  return (
    <Card id="cli-access">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-primary/10 p-2">
            <KeyRound aria-hidden="true" className="h-4 w-4 text-primary" />
          </div>
          <div>
            <CardTitle className="text-base">CLI access</CardTitle>
            <CardDescription>
              Manage token permissions for ServerMon commands and automation.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="ml-auto"
            aria-label="How to install, update, and use the CLI"
            title="How to install, update, and use the CLI"
            onClick={openHelp}
          >
            <Info aria-hidden className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void refresh()}
            >
              Refresh tokens
            </Button>
          </div>
        )}
        {list && (
          <>
            <form onSubmit={handleCreate} className="flex flex-wrap items-end gap-3">
              <div className="min-w-0 flex-1 basis-40">
                <Input
                  label="Token name"
                  value={name}
                  maxLength={60}
                  required
                  placeholder="e.g. CI health checks"
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <label className="space-y-1 text-sm">
                <span>Expires in</span>
                <select
                  value={lifetimeDays}
                  onChange={(event) => setLifetimeDays(event.target.value === '90' ? 90 : 30)}
                  className="block min-h-11 rounded-lg border border-border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value={30}>30 days</option>
                  <option value={90}>90 days</option>
                </select>
              </label>
              <fieldset className="basis-full" disabled={busy}>
                <legend className="text-sm font-medium">Permissions</legend>
                <div className="flex flex-wrap gap-x-5">
                  {CLI_PERMISSIONS.map((permission) => (
                    <label key={permission} className="flex min-h-11 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={permissions.includes(permission)}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setPermissions((current) =>
                            checked
                              ? [...current, permission]
                              : current.filter((item) => item !== permission)
                          );
                        }}
                        className="h-4 w-4 accent-primary"
                      />
                      {permissionLabels[permission]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <Button
                type="submit"
                size="lg"
                disabled={busy || !name.trim() || !permissions.length}
              >
                Create token
              </Button>
            </form>
            {issued && (
              <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
                <div>
                  <p className="text-sm font-medium">Copy the token for {issued.metadata.name}</p>
                  <p className="text-sm text-muted-foreground">
                    Save it in your secret manager. It is shown once.
                  </p>
                </div>
                <Input
                  aria-label="New CLI token"
                  readOnly
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                  value={issued.token}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <code className="block break-all text-xs text-muted-foreground">
                  ./scripts/servermon auth login --server {window.location.origin}
                </code>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" onClick={() => void copyToken()}>
                    <Copy aria-hidden="true" className="h-4 w-4" /> Copy token
                  </Button>
                  <Button type="button" variant="ghost" onClick={clearIssued}>
                    Hide token
                  </Button>
                  <span role="status" className="text-sm text-muted-foreground">
                    {copyStatus}
                  </span>
                </div>
              </div>
            )}
            {list.tokens.length ? (
              <ul
                aria-label="Saved CLI tokens"
                className="divide-y divide-border rounded-lg border border-border"
              >
                {list.tokens.map((row) => (
                  <li
                    key={row.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="break-all text-sm font-medium">{row.name}</span>
                        <Badge variant={badges[row.status].variant}>
                          {badges[row.status].label}
                        </Badge>
                        {row.permissions.map((permission) => (
                          <Badge key={permission} variant="outline">
                            {permissionLabels[permission]}
                          </Badge>
                        ))}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        Expires <time dateTime={row.expiresAt}>{formatDate(row.expiresAt)}</time>
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {row.status === 'active' && row.unlinked && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setPending({ action: 'link-account', row })}
                        >
                          Link to my account
                        </Button>
                      )}
                      {row.status === 'active' &&
                        !row.unlinked &&
                        row.permissions.includes('execute') && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => setPending({ action: 'approve-databases', row })}
                          >
                            Approve database operations
                          </Button>
                        )}
                      {row.status !== 'revoked' && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy}
                          aria-label={`Rotate ${row.name}`}
                          onClick={() => setPending({ action: 'rotate', row })}
                        >
                          Rotate
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy}
                        aria-label={`${row.status === 'active' ? 'Revoke' : 'Remove'} ${row.name}`}
                        onClick={() =>
                          setPending({ action: row.status === 'active' ? 'revoke' : 'remove', row })
                        }
                      >
                        {row.status === 'active' ? 'Revoke' : 'Remove'}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No managed CLI tokens yet.</p>
            )}
            {list.environmentToken && (
              <p className="text-sm text-muted-foreground">
                An environment token is {list.environmentToken.status}. Manage it in the server
                configuration.
              </p>
            )}
          </>
        )}
      </CardContent>
      {pending && (
        <ConfirmationModal
          isOpen
          title={actionLabels[pending.action]}
          message={pending.row.name + '. ' + actionMessages[pending.action]}
          confirmLabel={actionLabels[pending.action]}
          onCancel={() => setPending(null)}
          isLoading={busy}
          onConfirm={() =>
            void applyChange('PATCH', {
              action: pending.action,
              id: pending.row.id,
              revision: pending.row.revision,
            })
          }
        />
      )}
      <CliHelpModal
        info={installInfo}
        origin={typeof window === 'undefined' ? '' : window.location.origin}
        open={helpOpen}
        onOpenChange={setHelpOpen}
      />
    </Card>
  );
}
