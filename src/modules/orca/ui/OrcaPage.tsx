'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { OrcaSetup, GatewayStep, verifyGateway, type Setup, type GatewayStatus } from './OrcaSetup';
import { Fields } from './Fields';
import { OrcaServiceActivity } from './OrcaServiceActivity';
import { flushSync } from 'react-dom';
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  Expand,
  KeyRound,
  LayoutGrid,
  LoaderCircle,
  Minimize2,
  RefreshCw,
  Settings2,
  SquareTerminal,
  Waves,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import type { Snapshot } from '@/lib/orca/runtime';
import type { history } from '@/lib/orca/jobs';

const tabs = [
  ['Overview', LayoutGrid],
  ['Workspace', SquareTerminal],
  ['Diagnostics', Activity],
  ['Settings', Settings2],
] as const;
type State = Snapshot &
  GatewayStatus & {
    connections: number;
    errors: number;
    operations: Awaited<ReturnType<typeof history>>;
  };
type Device = { deviceId: string; scope: string; lastSeenAt: number | null };
const messages: Record<string, string> = {
  missing:
    'Install the matching Orca desktop package or check the configured CLI and its dependencies.',
  stopped: 'Start Orca under the approved development account.',
  'missing bundle':
    'The daemon has no web client. Use the desktop distribution with its matching renderer.',
  incompatible: 'Install the pinned version before connecting.',
  'incompatible web client': 'The web entry is missing or does not match this release.',
  'RPC unavailable': 'The WebSocket handshake failed. Check the runtime and its listener.',
};
const confirms: Record<string, string> = {
  pair: 'This browser will be able to open terminals and access your development account. Pair only on a trusted device. Unused offers will be replaced.',
  install: 'Download, verify and start the pinned Linux desktop package as the configured user?',
  update:
    'This will activate the pinned release. Back up the profile first. Active work may be interrupted.',
  uninstall:
    'Remove the managed user service and stop active work? Program archives, profiles and native histories are retained.',
  restart: 'Restarting Orca may interrupt active terminals and agents. Save your work first.',
  stop: 'Stopping Orca may interrupt active terminals and agents. Save your work first.',
  revoke: 'Remove this device’s Orca access? It will need to pair again.',
};
type Installation = { user: string; boot: boolean; rootConfirmed?: true };
type StatusResponse = { setup: Setup } | (State & { setup?: undefined });
type ActionResponse = {
  code?: string;
  entry?: string;
  fragment?: string;
  latest?: string;
  lines?: string[];
  devices?: Device[];
};
async function api(): Promise<StatusResponse>;
async function api(action: string, device?: string, setup?: Installation): Promise<ActionResponse>;
async function api(
  action?: string,
  device?: string,
  setup?: Installation
): Promise<StatusResponse | ActionResponse> {
  const response = await fetch(
    '/api/modules/orca',
    action
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action,
            device,
            confirmed: !!confirms[action] || action === 'setup' || action === 'enable',
            ...setup,
          }),
        }
      : { cache: 'no-store' }
  );
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : 'Request failed.';
    throw new Error(message);
  }
  if (!data || typeof data !== 'object') throw new Error('Unexpected response from server.');
  return data as StatusResponse | ActionResponse;
}

export default function OrcaPage() {
  const [tab, setTab] = useState<string>('Overview');
  const [state, set] = useState<State>();
  const [setup, setSetup] = useState<Setup>();
  const [verified, verify] = useState<boolean>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirm, ask] = useState<{ action: string; device?: string }>();
  const [devices, list] = useState<Device[]>();
  const [latest, version] = useState('');
  const [expanded, expand] = useState(false);
  const [opened, open] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [logs, setLogs] = useState<string[]>();
  const [notice, notify] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const loading = useRef(false);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showNotice = useCallback((message: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    notify(message);
    noticeTimer.current = setTimeout(() => {
      notify('');
      noticeTimer.current = null;
    }, 2500);
  }, []);
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    []
  );
  const active = state?.operations.find((o) => !o.result);
  const ready = state?.status === 'ready';
  const connected = ready && (!state.guided || (!!state.gateway && verified === true));
  const pollingFast = !!active || (!!state?.guided && !state.gateway);
  useEffect(() => {
    if (!state?.guided || !state.gateway) return;
    let ignore = false;
    const test = async () => {
      const ok = await verifyGateway(state);
      if (!ignore) verify(ok);
    };
    void test();
    const timer = setInterval(() => {
      if (!document.hidden) void test();
    }, 10000);
    window.addEventListener('focus', test);
    return () => {
      ignore = true;
      clearInterval(timer);
      window.removeEventListener('focus', test);
    };
  }, [state]);
  const refresh = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setRefreshing(true);
    try {
      const data = await api();
      setSetup(data.setup);
      set(data.setup ? undefined : data);
      if (data.setup) setError('');
    } catch (e) {
      set(undefined);
      open(false);
      expand(false);
      setError(e instanceof Error ? e.message : 'Status unavailable.');
    } finally {
      loading.current = false;
      setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    const initial = setTimeout(refresh, opened ? 3500 : 0);
    const timer = setInterval(
      () => {
        if (!document.hidden) void refresh();
      },
      pollingFast ? 4000 : 30000
    );
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [refresh, pollingFast, opened]);
  async function perform(action: string, device?: string, installation?: Installation) {
    ask(undefined);
    setBusy(action);
    setError('');
    if (noticeTimer.current) {
      clearTimeout(noticeTimer.current);
      noticeTimer.current = null;
    }
    notify('');
    const popup = action === 'tab' ? window.open('about:blank', '_blank') : null;
    if (popup) popup.opener = null;
    try {
      if (action === 'tab' && !popup)
        throw new Error('Allow pop-ups to open Orca in a separate tab.');
      if (
        state?.guided &&
        ['pair', 'tab', 'launch'].includes(action) &&
        !(await verifyGateway(state))
      ) {
        verify(false);
        throw new Error('The workspace address could not be verified. Check Overview.');
      }
      const result = await api(action === 'tab' ? 'launch' : action, device, installation);
      if (result.code && state) {
        const r = await fetch(state.client + '/exchange', {
          method: 'POST',
          body: result.code,
          credentials: 'include',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
        });
        if (!r.ok)
          throw new Error(
            'Session exchange failed. Check the two HTTPS origins and sign in again.'
          );
        // Re-pairing must bootstrap Orca with the new offer. A hash-only
        // navigation leaves the previous client running with stale credentials.
        if (!popup && opened) flushSync(() => setGeneration((value) => value + 1));
        const target = popup ?? frame.current?.contentWindow;
        if (!target) throw new Error('Workspace unavailable. Try a separate tab.');
        target.location.replace((result.entry ?? '') + (result.fragment ?? ''));
        if (!popup) {
          open(true);
          setTab('Workspace');
        }
      } else if (action === 'updates') version(result.latest ?? '');
      else if (action === 'logs') setLogs(result.lines);
      else if (action === 'devices') list(result.devices);
      else if (action === 'revoke') list((await api('devices')).devices);
      else await refresh();
    } catch (e) {
      popup?.close();
      setError(
        e instanceof TypeError
          ? 'Could not connect. Check the HTTPS gateway, browser cookies and network.'
          : e instanceof Error
            ? e.message
            : 'Request failed.'
      );
    } finally {
      setBusy('');
    }
  }
  function act(action: string, device?: string) {
    if (confirms[action] || (state?.guided && action === 'enable')) ask({ action, device });
    else void perform(action, device);
  }
  const disabled = !!busy || !!active;
  const control = (action: string, label: string) => (
    <Button
      key={action}
      variant={['stop', 'uninstall'].includes(action) ? 'destructive' : 'outline'}
      disabled={disabled || state?.status === 'conflict'}
      onClick={() => act(action)}
    >
      {label}
    </Button>
  );
  const workspace = tab === 'Workspace';
  const managed = state?.mode === 'managed';
  const p = state?.runtime;
  if (setup)
    return (
      <OrcaSetup
        key={setup.users.join(',')}
        setup={setup}
        busy={!!busy}
        error={error}
        retry={() => void refresh()}
        install={(user, boot, rootConfirmed) =>
          void perform('setup', undefined, { user, boot, rootConfirmed })
        }
      />
    );
  const last = state?.operations[0];
  const failed = !!last?.result && last.result !== 'Completed';
  const retryInstall =
    state?.guided &&
    !ready &&
    !active &&
    ((failed && last.action === 'install') || state.status === 'missing');
  return (
    <section
      className={
        expanded && workspace ? 'fixed inset-0 z-50 flex flex-col bg-background p-2' : 'space-y-4'
      }
    >
      {!(expanded && workspace) && (
        <nav aria-label="Orca views" className="flex flex-wrap items-center gap-1 border-b pb-2">
          {tabs.map(([name, Icon]) => (
            <Button
              key={name}
              variant="ghost"
              aria-pressed={name === tab}
              onClick={() => setTab(name)}
            >
              <Icon size={16} aria-hidden="true" />
              {name}
            </Button>
          ))}
          <Button
            className="ml-auto"
            variant="ghost"
            aria-label="Refresh status"
            disabled={refreshing}
            onClick={() => {
              setError('');
              void refresh();
            }}
          >
            <RefreshCw
              size={16}
              aria-hidden="true"
              className={refreshing ? 'animate-spin' : undefined}
            />
          </Button>
        </nav>
      )}
      {error && (
        <p
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      )}
      {!state && !error && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border bg-card p-5 text-sm text-muted-foreground"
        >
          <LoaderCircle size={16} aria-hidden="true" className="animate-spin text-primary" />
          <span>Checking Orca…</span>
        </div>
      )}
      {state && (
        <>
          {state.user === 'root' && !(expanded && workspace) && (
            <p className="rounded-md border border-destructive/40 p-3 text-sm font-medium text-destructive">
              Root workspace · Agents and paired browsers have full system access on {state.host}.
            </p>
          )}
          {active && (
            <p role="status" className="text-sm text-primary">
              {active.stage}…
            </p>
          )}
          {state.guided && failed && (
            <p className="text-sm text-destructive" role="alert">
              {last.result}
            </p>
          )}
          {state.guided && tab === 'Overview' && (!state.gateway || verified !== true) && (
            <GatewayStep state={state} checking={verified === undefined} />
          )}
          {!ready && !active && !retryInstall && (
            <p className="rounded-xl border bg-muted p-4 text-sm" role="status">
              {state.error ?? messages[state.status]}
            </p>
          )}
          {tab === 'Overview' && (
            <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
              <section className="rounded-xl border bg-card p-5">
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-primary/10 p-3 text-primary">
                    <Waves aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold">{state.host}</h2>
                    <p className="text-xs text-muted-foreground">
                      {state.user} · {managed ? 'ServerMon managed' : 'Externally managed'}
                    </p>
                  </div>
                  <span className="ml-auto flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-xs font-medium capitalize">
                    {ready && (
                      <CheckCircle2 size={14} aria-hidden="true" className="text-primary" />
                    )}
                    {state.status}
                  </span>
                </div>
                <Fields
                  items={{
                    Version: state.version,
                    Package: state.packageType,
                    Listener: '127.0.0.1:' + state.port,
                    Service: state.service,
                    'Auto-start': state.autostart,
                    Uptime: p?.uptime,
                  }}
                />
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    disabled={!connected || disabled}
                    onClick={() => (opened ? setTab('Workspace') : act('launch'))}
                  >
                    Open workspace <ArrowUpRight size={16} aria-hidden="true" />
                  </Button>
                  {retryInstall ? (
                    <Button
                      variant="outline"
                      disabled={disabled}
                      onClick={() => ask({ action: 'setup' })}
                    >
                      Retry installation
                    </Button>
                  ) : (
                    managed &&
                    (state.status === 'missing' ? (
                      control('install', 'Install Orca')
                    ) : p ? (
                      <>
                        {control('restart', 'Restart')}
                        {control('stop', 'Stop')}
                      </>
                    ) : (
                      control('start', 'Start')
                    ))
                  )}
                </div>
              </section>
              <section className="rounded-xl border bg-card p-5">
                <h2 className="font-semibold">Browser access</h2>
                <p className="my-3 text-sm leading-relaxed text-muted-foreground">
                  Pair once on a trusted browser to use Orca’s projects, agents and terminals as{' '}
                  <strong>{state.user}</strong>. Open the workspace directly on later visits.
                </p>
                <Button
                  variant="outline"
                  disabled={!connected || disabled}
                  onClick={() => act('pair')}
                >
                  <KeyRound size={16} aria-hidden="true" />
                  Pair browser
                </Button>
                <p className="mt-5 border-t pt-4 text-xs leading-relaxed text-muted-foreground">
                  Signing out ends ServerMon access. Manage paired devices in Settings to revoke an
                  Orca pairing.
                </p>
              </section>
            </div>
          )}
          <div
            hidden={!workspace}
            className={expanded ? 'min-h-0 flex-1' : 'h-[calc(100dvh-12rem)] min-h-96'}
          >
            <div className="flex h-full flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-auto text-xs text-muted-foreground">
                  {state.connections
                    ? state.connections + ' gateway connections'
                    : opened
                      ? 'No active connection yet. Check pairing or try a new tab.'
                      : 'Not connected'}
                </span>
                <Button
                  variant="outline"
                  disabled={!connected || disabled}
                  onClick={() => act('pair')}
                >
                  <KeyRound size={15} aria-hidden="true" />
                  Pair browser
                </Button>
                <Button
                  variant="outline"
                  disabled={!connected || disabled}
                  onClick={() => act('launch')}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  {opened ? 'Reload' : 'Connect'}
                </Button>
                <Button
                  variant="ghost"
                  disabled={!connected || disabled}
                  onClick={() => act('tab')}
                >
                  <ArrowUpRight size={16} aria-hidden="true" />
                  New tab
                </Button>
                <Button
                  variant="ghost"
                  aria-label={expanded ? 'Exit full screen' : 'Expand'}
                  onClick={() => expand(!expanded)}
                >
                  {expanded ? (
                    <Minimize2 size={16} aria-hidden="true" />
                  ) : (
                    <Expand size={16} aria-hidden="true" />
                  )}
                </Button>
              </div>
              {!opened && (
                <p className="m-auto max-w-md p-4 text-center text-sm text-muted-foreground">
                  Connect with your saved pairing, or pair this browser. If embedding is blocked,
                  open Orca in a new tab.
                </p>
              )}
              <iframe
                key={generation}
                hidden={!opened}
                ref={frame}
                title="Orca workspace"
                referrerPolicy="no-referrer"
                allow={`clipboard-read ${state.client}; clipboard-write ${state.client}; fullscreen ${state.client}`}
                className="min-h-0 w-full flex-1 rounded-lg border"
              />
            </div>
          </div>
          {tab === 'Diagnostics' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="rounded-xl border p-5">
                <h2 className="font-semibold">Runtime health</h2>
                <Fields
                  items={{
                    'Web client': state.http ? 'Verified' : 'Unavailable',
                    WebSocket: state.rpc ? 'Ready' : 'Unavailable',
                    Probe: state.latency + ' ms',
                    PID: p?.pid,
                    CPU: p && p.cpu + '%',
                    Memory: p && p.memoryMiB + ' MiB',
                    Architecture: state.arch,
                    'Gateway connections': state.connections,
                    'Proxy errors': state.errors,
                  }}
                />
                <Button
                  variant="outline"
                  onClick={() =>
                    void navigator.clipboard.writeText(JSON.stringify(state, null, 2)).then(
                      () => showNotice('Copied'),
                      () => showNotice('Clipboard unavailable')
                    )
                  }
                >
                  <Copy size={15} aria-hidden="true" />
                  {notice || 'Copy diagnostics'}
                </Button>
              </section>
              <OrcaServiceActivity
                managed={!!managed}
                busy={!!busy}
                logs={logs}
                operations={state.operations}
                onReadLogs={() => act('logs')}
              />
            </div>
          )}
          {tab === 'Settings' && (
            <section className="rounded-xl border p-5">
              <h2 className="font-semibold">Host configuration</h2>
              <p className="my-2 text-sm text-muted-foreground">
                {state.guided
                  ? 'ServerMon manages this installation using the approved Linux account.'
                  : 'The host administrator selects the account, installation and origins in the ServerMon environment.'}
              </p>
              <Fields
                items={{
                  Account: state.user,
                  Profile: state.profile,
                  ...state.providerPaths,
                  CLI: state.executable,
                  Origin: state.client,
                  'Pinned release': state.required,
                  'Latest upstream': latest || 'Unchecked',
                }}
              />
              <p className="mt-3 text-sm text-muted-foreground">
                Agents shows histories visible to this Orca process. Check All and verify the
                account and worktree before resuming. Other OS users and arbitrary Antigravity homes
                are unsupported. An empty list may mean a profile is unavailable.
              </p>
              <div className="my-3 flex flex-wrap gap-2">
                {control('updates', 'Check for updates')}
                {managed && state.version && (
                  <>
                    {state.autostart === 'enabled'
                      ? control('disable', 'Disable auto-start')
                      : control('enable', 'Enable auto-start')}
                    {state.version !== state.required &&
                      control('update', 'Update to ' + state.required)}
                    {control('uninstall', 'Uninstall service')}
                  </>
                )}
              </div>
              <h2 className="mb-3 mt-6 font-semibold">Paired devices</h2>
              <Button
                variant="outline"
                disabled={!ready || disabled}
                onClick={() => act('devices')}
              >
                List devices
              </Button>
              {devices?.length === 0 && (
                <p className="mt-3 text-sm text-muted-foreground">No paired devices.</p>
              )}
              {devices && devices.length > 0 && (
                <ul aria-label="Paired devices" className="mt-2 divide-y">
                  {devices.map((d) => (
                    <li
                      key={d.deviceId}
                      className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                    >
                      <span>
                        {d.scope} · {d.deviceId.slice(0, 8)} ·{' '}
                        {d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : 'Unused offer'}
                      </span>
                      <Button
                        variant="outline"
                        disabled={disabled}
                        onClick={() => act('revoke', d.deviceId)}
                      >
                        Revoke
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
      <ConfirmationModal
        isOpen={!!confirm}
        title="Confirm Orca action"
        message={
          confirm?.action === 'setup'
            ? 'Prepare Linux dependencies and install Orca again as ' +
              state?.user +
              (last?.boot ? ' with auto-start enabled?' : '?')
            : confirm?.action === 'enable'
              ? 'Enable auto-start and keep this account’s systemd user manager running after logout?'
              : (confirms[confirm?.action ?? ''] ?? '')
        }
        onCancel={() => ask(undefined)}
        onConfirm={() =>
          confirm &&
          void perform(
            confirm.action,
            confirm.device,
            confirm.action === 'setup' && state
              ? {
                  user: state.user,
                  boot: last?.boot ?? false,
                  rootConfirmed: state.user === 'root' ? true : undefined,
                }
              : undefined
          )
        }
        variant={confirm?.action === 'pair' ? 'info' : 'warning'}
      />
    </section>
  );
}
