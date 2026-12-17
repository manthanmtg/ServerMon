import { execFile } from 'node:child_process';
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  X509Certificate,
} from 'node:crypto';
import {
  chown,
  chmod,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  statfs,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  hostingInstruction,
  managedConnection,
  tunnelPath,
  type HostReport,
  type HostingPhase,
  type HostingInstruction,
} from './hostingProtocol';

const exec = promisify(execFile);
async function command(binary: string, args: string[]) {
  return (
    await exec(binary, args, {
      timeout: binary === 'apt-get' ? 300000 : 60000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
    })
  ).stdout.trim();
}
class SetupFailure extends Error {
  constructor(readonly phase: HostingPhase) {
    super(phase);
  }
}
async function exists(file: string) {
  try {
    await lstat(file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}
async function atomic(file: string, text: string, group?: number) {
  const stage = file + '.' + randomUUID();
  try {
    await writeFile(stage, text, { flag: 'wx', mode: 0o600, flush: true });
    if (group !== undefined) {
      await chown(stage, 0, group);
      await chmod(stage, 0o640);
    }
    await rename(stage, file);
  } finally {
    await rm(stage, { force: true });
  }
}
type Run = typeof command;
export async function ensurePrerequisites(run: Run, debian: boolean) {
  const needed: string[] = [];
  try {
    await run('openssl', ['version']);
  } catch {
    needed.push('openssl');
  }
  try {
    await run('docker', ['--version']);
  } catch {
    needed.push('docker.io');
  }
  if (needed.length) {
    if (!debian) throw new SetupFailure('packages');
    try {
      await run('apt-get', ['update']);
      await run('apt-get', ['install', '--no-remove', '--no-install-recommends', '-y', ...needed]);
    } catch {
      throw new SetupFailure('packages');
    }
  }
  try {
    await run('openssl', ['version']);
    try {
      await run('docker', ['info', '--format', '{{.ServerVersion}}']);
    } catch {
      await run('systemctl', ['enable', '--now', 'docker.service']);
      await run('docker', ['info', '--format', '{{.ServerVersion}}']);
    }
  } catch {
    throw new SetupFailure('docker');
  }
}

export function hostEnvironment(
  env: string,
  previous: string | undefined,
  id: string,
  transport: string
) {
  if (
    !/^[a-f0-9]{24}$/.test(id) ||
    /^\s*(?:export\s+)?SERVERMON_DB_(?:NODE_ID|TUNNEL_\w+|GATEWAY_BIND|MANAGED_CONNECTION)\s*=/m.test(
      env
    )
  )
    throw new SetupFailure('conflict');
  const read = (source: string, name: string) => {
    const matches = source
      .split('\n')
      .map((line) => line.trim().replace(/^export\s+/, ''))
      .filter((line) => line.split('=', 1)[0].trim() === name);
    if (matches.length > 1 || matches.some((line) => !line.startsWith(name + '=')))
      throw new SetupFailure('conflict');
    return matches[0]
      ?.slice(name.length + 1)
      .trim()
      .replace(/^["']|["']$/g, '');
  };
  if (previous && read(previous, 'SERVERMON_DB_NODE_ID') !== id) throw new SetupFailure('conflict');
  const lines = ['SERVERMON_DB_NODE_ID=' + id, 'SERVERMON_DB_MANAGED_CONNECTION=' + transport];
  const keys = ['SERVERMON_DATABASE_KEY', 'SERVERMON_DATABASE_BACKUP_KEY'].map((name) => {
    const original = read(env, name);
    const saved = read(previous ?? '', name);
    if (saved && original && original !== saved) throw new SetupFailure('conflict');
    if (previous && !original && !saved) throw new SetupFailure('conflict');
    const value = original ?? saved ?? randomBytes(32).toString('hex');
    if (!/^[a-f0-9]{64}$/i.test(value)) throw new SetupFailure('conflict');
    if (!original) lines.push(name + '=' + value);
    return value;
  });
  if (keys[0].toLowerCase() === keys[1].toLowerCase()) throw new SetupFailure('conflict');
  const data = read(env, 'SERVERMON_DATABASES_ROOT') ?? '/var/lib/servermon/databases';
  const customBackup = read(env, 'SERVERMON_DATABASE_BACKUP_ROOT');
  const backup = customBackup ?? '/var/lib/servermon/database-backups';
  if (!customBackup) lines.push('SERVERMON_DATABASE_BACKUP_ROOT=' + backup);
  for (const dir of [data, backup])
    if (!path.isAbsolute(dir) || dir === '/' || path.normalize(dir) !== dir || dir.endsWith('/'))
      throw new SetupFailure('storage');
  if (data === backup || backup.startsWith(data + '/') || data.startsWith(backup + '/'))
    throw new SetupFailure('storage');
  return { text: lines.join('\n') + '\n', data, backup, localBackup: !customBackup };
}

const dir = '/etc/servermon/database-hosting';
const transport = dir + '/transport.json';
const envFile = dir + '/env';
const identity = dir + '/identity.pem';
const unit = '/etc/systemd/system/servermon.service.d';
const dropin = unit + '/70-database-hosting.conf';
function serviceOverride(needsGroup: boolean) {
  return (
    '[Service]\nEnvironmentFile=' +
    envFile +
    '\n' +
    (needsGroup ? 'SupplementaryGroups=docker\n' : '')
  );
}
async function prepare(id: string) {
  const env = await readFile('/etc/servermon/env', 'utf8');
  const previous = (await exists(envFile)) ? await readFile(envFile, 'utf8') : undefined;
  if (!previous && (await exists(dropin))) throw new SetupFailure('conflict');
  const config = hostEnvironment(env, previous, id, transport);
  const user =
    (await command('systemctl', ['show', 'servermon.service', '-p', 'User', '--value'])) || 'root';
  if (!/^[a-z_][a-z0-9_-]*$/i.test(user)) throw new SetupFailure('conflict');
  const uid = Number(await command('id', ['-u', user]));
  const gid = Number(await command('id', ['-g', user]));
  if (!Number.isInteger(uid) || !Number.isInteger(gid)) throw new SetupFailure('conflict');
  if (
    (await exists(dropin)) &&
    (await readFile(dropin, 'utf8')) !== serviceOverride(user !== 'root')
  )
    throw new SetupFailure('conflict');
  await ensurePrerequisites(command, await exists('/etc/debian_version'));
  if (user !== 'root') {
    try {
      await command('getent', ['group', 'docker']);
    } catch {
      throw new SetupFailure('docker');
    }
  }
  try {
    for (const root of [config.data, config.backup]) {
      if (!(await exists(root))) {
        if (
          previous ||
          (root === config.backup && !config.localBackup) ||
          !['/var/lib/servermon/databases', '/var/lib/servermon/database-backups'].includes(root) ||
          (await realpath('/var/lib/servermon')) !== '/var/lib/servermon'
        )
          throw new Error();
        await mkdir(root, { mode: 0o700 });
        await chown(root, uid, gid);
      }
      if ((await realpath(root)) !== root) throw new Error();
      const info = await lstat(root);
      if (!info.isDirectory() || info.mode & 0o022) throw new Error();
      await command('runuser', ['-u', user, '--', 'test', '-w', root]);
      const disk = await statfs(root);
      if (disk.bavail * disk.bsize < 512 * 1024 * 1024) throw new Error();
    }
  } catch {
    throw new SetupFailure('storage');
  }
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if ((await realpath(dir)) !== dir || (await lstat(dir)).uid !== 0)
    throw new SetupFailure('conflict');
  await chown(dir, 0, gid);
  await chmod(dir, 0o710);
  if (!(await exists(identity))) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    await atomic(identity, privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  }
  const key = await readFile(identity, 'utf8');
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
  await atomic(envFile, config.text);
  return { publicKey, key, gid, localBackup: config.localBackup, needsGroup: user !== 'root' };
}

type Settings = Awaited<ReturnType<typeof prepare>>;
export class DatabaseHostingAgent {
  private report: HostReport = { phase: 'available' };
  private settings?: Settings;
  private busy = false;
  private desired?: HostingInstruction;
  constructor(
    private id: string,
    private hub: string
  ) {}
  snapshot(supported: boolean): HostReport {
    if (!this.hub.startsWith('https://')) return { phase: 'https' };
    if (process.platform !== 'linux' || process.getuid?.() !== 0) return { phase: 'unsupported' };
    if (!supported && !this.report.generation) return { phase: 'upgrade' };
    return this.report;
  }
  async apply(raw: unknown, supported: boolean) {
    const parsed = hostingInstruction.safeParse(raw);
    if (
      !parsed.success ||
      !this.hub.startsWith('https://') ||
      process.platform !== 'linux' ||
      process.getuid?.() !== 0
    )
      return;
    const cmd = parsed.data;
    this.desired = cmd;
    if (this.busy) return;
    const current = () =>
      this.desired?.generation === cmd.generation && this.desired.enabled === cmd.enabled;
    if (
      this.report.generation === cmd.generation &&
      (!cmd.enabled || !cmd.grant || this.report.serial === cmd.grant.serial)
    )
      return;
    if (cmd.enabled && !supported) return;
    this.busy = true;
    try {
      if (!cmd.enabled) {
        await rm(transport, { force: true });
        this.report = { generation: cmd.generation, phase: 'disabled' };
        this.settings = undefined;
        return;
      }
      if (this.report.generation !== cmd.generation || !this.settings) {
        this.report = { generation: cmd.generation, phase: 'preparing' };
        this.settings = await prepare(this.id);
        this.report = {
          generation: cmd.generation,
          phase: 'issuing',
          publicKey: this.settings.publicKey,
          localBackup: this.settings.localBackup,
        };
      }
      if (!cmd.grant || !current()) return;
      const { key, gid, needsGroup } = this.settings;
      const cert = new X509Certificate(cmd.grant.cert);
      const ca = new X509Certificate(cmd.grant.ca);
      if (
        !ca.ca ||
        cert.subject !== 'CN=' + this.id ||
        !cert.verify(ca.publicKey) ||
        !cert.checkPrivateKey(createPrivateKey(key))
      )
        throw new SetupFailure('identity');
      const url = new URL(tunnelPath, this.hub);
      url.protocol = 'wss:';
      const connection = managedConnection.parse({ ...cmd.grant, key, url: url.href });
      await atomic(transport, JSON.stringify(connection), gid);
      if (!current()) return;
      const contents = serviceOverride(needsGroup);
      const installed = await exists(dropin);
      if (installed && (await readFile(dropin, 'utf8')) !== contents)
        throw new SetupFailure('conflict');
      if (!installed || !(await exists(dir + '/activated'))) {
        await mkdir(unit, { recursive: true, mode: 0o755 });
        if (!installed) await atomic(dropin, contents);
        try {
          await command('systemctl', ['daemon-reload']);
          await command('systemctl', ['restart', 'servermon.service']);
          await atomic(dir + '/activated', this.id);
        } catch {
          if (!installed) {
            await rm(dropin, { force: true });
            await command('systemctl', ['daemon-reload']).catch(() => {});
            await command('systemctl', ['restart', 'servermon.service']).catch(() => {});
          }
          throw new SetupFailure('restart');
        }
      }
      this.report = { ...this.report, phase: 'configured', serial: cmd.grant.serial };
    } catch (e) {
      this.report = {
        generation: cmd.generation,
        phase: e instanceof SetupFailure ? e.phase : 'failed',
      };
    } finally {
      this.busy = false;
      if (!current()) void this.apply(this.desired, supported);
    }
  }
}
