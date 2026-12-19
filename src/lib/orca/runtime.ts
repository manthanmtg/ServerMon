import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { hostname, userInfo } from 'node:os';
import { promisify } from 'node:util';
import { WebSocket } from 'ws';
import { hostCommand } from './host';
import { advertised, entry, providerEnvironment, release, unit, type Config } from './config';

const exec = promisify(execFile);
const opts = {
  encoding: 'utf8' as const,
  timeout: 5000,
  maxBuffer: 65536,
  env: { NODE_ENV: 'production' as const, PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' },
};
export const linux = process.platform === 'linux';
export class OrcaError extends Error {}
export async function account(c: Config) {
  let { uid, homedir: home, username } = userInfo();
  const root = uid === 0;
  if (linux) {
    const { stdout } = await exec('/usr/bin/getent', ['passwd', c.user], opts);
    const fields = stdout.trim().split(':');
    username = fields[0];
    uid = Number(fields[2]);
    home = fields[5];
  }
  if (
    username !== c.user ||
    (username === 'root'
      ? !(linux && c.guided && c.mode === 'managed' && uid === 0 && home === '/root')
      : !(uid > 0)) ||
    (!root && !c.guided && uid !== process.getuid?.()) ||
    !/^\/[\w./-]+$/.test(home)
  )
    throw new OrcaError('Check the approved Orca account and home directory.');
  const base = home + '/.local/share/servermon-orca';
  const executable =
    c.mode === 'managed'
      ? base + '/current/opt/Orca/resources/bin/orca-ide'
      : (c.executable ?? '/opt/Orca/resources/bin/orca-ide');
  const profile = c.profile ?? (c.mode === 'managed' ? base + '/profile' : undefined);
  const env = {
    ...opts.env,
    PATH: home + '/.local/bin:/usr/local/bin:/opt/homebrew/bin:' + opts.env.PATH,
    HOME: home,
    USER: username,
    LOGNAME: username,
    ORCA_SERVE_RUNTIME: 'orcad',
    ...providerEnvironment(c),
    ...(profile ? { ORCA_USER_DATA_PATH: profile } : {}),
    ...(linux
      ? {
          XDG_RUNTIME_DIR: '/run/user/' + uid,
          DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/' + uid + '/bus',
        }
      : {}),
  };
  async function run(file: string, args: string[], timeout = 15000) {
    if (c.guided) {
      const call = (op: string, arg?: string) => hostCommand(c.user, op, arg, timeout);
      if (file === '/usr/bin/systemctl') return call(args[4]);
      if (file === '/usr/bin/journalctl') return call('logs');
      if (file === executable) {
        if (args[0] === '--version') return call('version');
        if (args[0] === 'status') return call('status');
        if (args[0] === 'pair') {
          if (args[1] === 'devices') return call('devices');
          if (args[1] === 'revoke') return call('revoke', args[2]);
          return call('pair', advertised(c));
        }
      }
      throw new OrcaError('Unsupported service command.');
    }
    const argv = root
      ? [
          '-u',
          username,
          '--',
          '/usr/bin/env',
          '-i',
          ...Object.entries(env).map(([name, value]) => name + '=' + value),
          file,
          ...args,
        ]
      : args;
    const { stdout } = await exec(root ? '/usr/sbin/runuser' : file, argv, {
      ...opts,
      env: root ? opts.env : env,
      timeout,
      cwd: home,
    });
    return stdout.trim();
  }
  return { uid, home, executable, profile, run };
}

export function parseListener(raw: string, port: number, uid: number) {
  const lines = raw.trim().split('\n');
  const pid = Number(lines[0].slice(1));
  if (
    !Number.isInteger(pid) ||
    pid < 2 ||
    lines.filter((s) => s.startsWith('p')).length !== 1 ||
    !lines.includes('u' + uid) ||
    lines.filter((s) => s.startsWith('n')).join() !== 'n127.0.0.1:' + port
  )
    throw new OrcaError(
      'Port conflict. Expected one loopback listener owned by the approved user.'
    );
  return pid;
}

async function portFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.setTimeout(1500, () => socket.destroy());
    socket.once('connect', () => socket.destroy());
    socket.once('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'ECONNREFUSED'));
    socket.once('close', () => resolve(false));
  });
}
async function listener(c: Config, uid: number) {
  const { stdout } = await (
    c.guided
      ? hostCommand(c.user, 'listener').then((stdout) => ({ stdout }))
      : exec(
          linux ? '/usr/bin/lsof' : '/usr/sbin/lsof',
          ['-nP', '-iTCP:' + c.port, '-sTCP:LISTEN', '-Fpun'],
          opts
        )
  ).catch((e: unknown) => {
    if (e && typeof e === 'object' && 'code' in e && e.code === 1 && 'stderr' in e && !e.stderr)
      return { stdout: '' };
    throw new OrcaError('Cannot inspect the listener. Install lsof and check permissions.');
  });
  if (!stdout) {
    if (await portFree(c.port)) return;
    throw new OrcaError('Port conflict. A listener exists but its owner could not be verified.');
  }
  const pid = parseListener(stdout, c.port, uid);
  const info = await exec(
    '/bin/ps',
    ['-ww', '-p', String(pid), '-o', 'etime=,pcpu=,rss=,args='],
    opts
  );
  const [uptime, cpu, rss, ...argv] = info.stdout.trim().split(/\s+/);
  const args = argv.join(' ');
  if (
    !args.includes('/orcad-server.js ') ||
    !args.includes(' --bind 127.0.0.1 ') ||
    !argv.includes('--refuse-public') ||
    !args.includes(' --port ' + c.port + ' ')
  )
    throw new OrcaError('Port conflict. The listener is not a verified loopback Orca runtime.');
  return {
    pid,
    uptime,
    cpu: Number(cpu),
    memoryMiB: Math.round(Number(rss) / 1024),
    bundle: argv.includes('--web-client-root'),
  };
}

export function compatible(html: Buffer) {
  return (
    createHash('sha256').update(html).digest('hex') ===
    '2ddaa336a027ca304ebe67fd4ee915281b0257a5aed6eb1baee8ab2935a53954'
  );
}
async function web(c: Config) {
  const r = await fetch('http://127.0.0.1:' + c.port + '/web-index.html', {
    headers: { 'accept-encoding': 'identity' },
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
    cache: 'no-store',
  });
  if (
    !r.ok ||
    !r.headers.get('content-type')?.startsWith('text/html') ||
    Number(r.headers.get('content-length')) !== 6898
  ) {
    await r.body?.cancel();
    return false;
  }
  return compatible(Buffer.from(await r.arrayBuffer()));
}
function handshake(c: Config) {
  return new Promise<boolean>((resolve) => {
    const ws = new WebSocket('ws://127.0.0.1:' + c.port + '/', {
      handshakeTimeout: 3000,
      maxPayload: 4096,
    });
    ws.on('error', () => resolve(false));
    ws.once('open', () => {
      resolve(true);
      ws.close();
    });
    ws.once('close', () => resolve(false));
  });
}

// Next handlers and the gateway can run in separate bundles in the same process.
// Coalesce concurrent probes. Never reuse a profile check across listener PIDs.
type ProbeCache = {
  pending?: { key: string; work: Promise<Snapshot> };
  verified?: { key: string; pid: number; until: number };
};
const cache = ((process as NodeJS.Process & { orcaProbe?: ProbeCache }).orcaProbe ??= {});
export function inspect(c: Config): Promise<Snapshot> {
  const key = JSON.stringify(c);
  if (cache.pending?.key === key) return cache.pending.work;
  const work = probe(c, key).finally(() => {
    if (cache.pending?.work === work) cache.pending = undefined;
  });
  cache.pending = { key, work };
  return work;
}
async function probe(c: Config, key: string) {
  const start = Date.now();
  const a = await account(c);
  const managed = c.mode === 'managed';
  const service = async (property: string) =>
    a
      .run('/usr/bin/systemctl', ['--user', 'show', unit, '-p', property, '--value'])
      .catch(() => 'unknown');
  const [version, state, autostart] = await Promise.all([
    a.run(a.executable, ['--version']).catch(() => ''),
    managed ? service('ActiveState') : 'external',
    managed ? service('UnitFileState') : 'external',
  ]);
  const base = {
    packageType: managed ? 'Linux desktop .deb' : 'External CLI',
    host: hostname(),
    arch: process.arch,
    version: /^\d+\.\d+\.\d+$/.test(version) ? version : null,
    mode: c.mode,
    user: c.user,
    executable: a.executable,
    profile: a.profile ?? 'Orca default',
    providerPaths: providerEnvironment(c),
    port: c.port,
    client: c.client,
    service: state,
    autostart,
    required: release,
  };
  let runtime: Awaited<ReturnType<typeof listener>>;
  let error: string | undefined;
  let unhealthy = false;
  let http = false,
    rpc = false;
  try {
    runtime = await listener(c, a.uid);
    if (runtime) {
      if (managed) {
        const [group, environment] = await Promise.all([
          service('ControlGroup'),
          service('Environment'),
        ]);
        const { stdout } = await exec('/bin/cat', ['/proc/' + runtime.pid + '/cgroup'], opts);
        if (!group.endsWith('/' + unit) || !stdout.trim().endsWith(':' + group))
          throw new OrcaError('Listener belongs to a different service. Use external mode.');
        const configured = environment
          .split(' ')
          .filter((v) => /^(CODEX_HOME|CLAUDE_CONFIG_DIR|XDG_DATA_HOME)=/.test(v));
        const expected = Object.entries(providerEnvironment(c)).map(([k, v]) => k + '=' + v);
        if (configured.sort().join(' ') !== expected.sort().join(' '))
          throw new OrcaError(
            'Provider paths changed. Restore the previous settings before replacing this unit.'
          );
      }
      if (version === release && runtime.bundle) {
        if (
          cache.verified?.key !== key ||
          cache.verified.pid !== runtime.pid ||
          cache.verified.until <= Date.now()
        ) {
          unhealthy = true;
          const { result } = JSON.parse(
            await a.run(a.executable, ['status', '--environment', 'local', '--json'], 30000)
          );
          if (!result?.app?.pid) throw new Error();
          unhealthy = false;
          if (
            result?.target?.kind !== 'local' ||
            result.app?.pid !== runtime.pid ||
            result.runtime?.appVersion !== release
          )
            throw new OrcaError('The configured profile and version do not match this listener.');
          cache.verified = { key, pid: runtime.pid, until: Date.now() + 30000 };
        }
        [http, rpc] = await Promise.all([web(c).catch(() => false), handshake(c)]);
      }
    }
  } catch (e) {
    error = unhealthy
      ? 'Orca is listening but its local status is unavailable. Check startup and profile settings.'
      : e instanceof OrcaError
        ? e.message
        : 'Could not verify the runtime.';
  }
  const status = unhealthy
    ? 'unhealthy'
    : error
      ? 'conflict'
      : !version
        ? 'missing'
        : version !== release
          ? 'incompatible'
          : !runtime
            ? 'stopped'
            : !runtime.bundle
              ? 'missing bundle'
              : !http
                ? 'incompatible web client'
                : !rpc
                  ? 'RPC unavailable'
                  : 'ready';
  return { ...base, status, runtime, error, http, rpc, latency: Date.now() - start };
}
export type Snapshot = Awaited<ReturnType<typeof probe>>;

export async function pairing(c: Config) {
  const a = await account(c);
  const raw = await a.run(a.executable, [
    'pair',
    '--environment',
    'local',
    '--address',
    advertised(c),
    '--rotate',
    '--json',
  ]);
  const { ok, result } = JSON.parse(raw);
  if (
    !ok ||
    result?.endpoint !== advertised(c) ||
    typeof result.webClientUrl !== 'string' ||
    !result.webClientUrl.startsWith(c.client + entry + '#pairing=orca%3A%2F%2Fpair%3F')
  )
    throw new OrcaError('Orca did not return a compatible pairing offer.');
  return new URL(result.webClientUrl).hash;
}

// Default-deny journal messages. Only fixed lifecycle facts are exposed.
export function journalFacts(raw: string) {
  const facts: string[] = [];
  for (const line of raw.split('\n')) {
    try {
      const { MESSAGE: text, __REALTIME_TIMESTAMP: stamp } = JSON.parse(line);
      if (typeof text !== 'string' || !/^\d{15,17}$/.test(stamp)) continue;
      const event = text.startsWith('[serve] running on orcad ')
        ? 'Runtime started'
        : text.startsWith('[serve] Orca serve exited')
          ? 'Runtime exited'
          : text.startsWith('Terminal daemon: live')
            ? 'Terminal daemon ready'
            : text.startsWith('Terminal daemon: unavailable')
              ? 'Terminal daemon unavailable'
              : text.startsWith('Pairing unavailable:')
                ? 'No startup offer'
                : null;
      if (event) facts.push(new Date(Number(stamp) / 1000).toISOString() + ' · ' + event);
    } catch {
      continue;
    }
  }
  return facts.slice(-20).reverse();
}

export async function serviceLogs(c: Config) {
  if (c.mode !== 'managed') return [];
  const a = await account(c);
  const raw = await a.run('/usr/bin/journalctl', [
    '--user',
    '--unit',
    unit,
    '--no-pager',
    '--lines=60',
    '--output=json',
    '--output-fields=MESSAGE',
  ]);
  return journalFacts(raw);
}
