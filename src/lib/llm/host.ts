import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  writeFile,
  statfs,
  rm,
  symlink,
  readlink,
  access,
} from 'node:fs/promises';
import * as si from 'systeminformation';
import { randomUUID } from 'node:crypto';
import {
  instance,
  serviceConfig,
  MiB,
  type Hardware,
  type Config,
  type serviceOps,
} from './contract';
import { Fault } from './errors';

const exec = promisify(execFile);
const root = '/opt/servermon-ollama';
const service = 'servermon-ollama.service';
const unit = '/etc/systemd/system/' + service;
const drop = unit + '.d/50-servermon.conf';
const marker = '# Managed by ServerMon LLM';
const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false
  );
const text = (p: string) => readFile(p, 'utf8').catch(() => '');
const cmd = async (bin: string, args: string[], timeout = 30000) =>
  (await exec(bin, args, { timeout })).stdout.trim();
const system = (...args: string[]) => cmd('systemctl', args);
const version = () =>
  /^\d+\.\d+\.\d+$/.test(process.env.SERVERMON_OLLAMA_VERSION ?? '') &&
  /^[a-f0-9]{64}$/.test(process.env.SERVERMON_OLLAMA_SHA256 ?? '')
    ? process.env.SERVERMON_OLLAMA_VERSION!
    : '';
const managed = async () => (await text(unit)).startsWith(marker + '\n');
const privileged = () =>
  process.platform === 'linux' &&
  process.getuid?.() === 0 &&
  process.env.SERVERMON_OLLAMA_MANAGE === '1';
async function canInstall() {
  return (
    privileged() &&
    !!version() &&
    ['x64', 'arm64'].includes(process.arch) &&
    (await exists('/run/systemd/system')) &&
    !(await exists(unit)) &&
    !(await exists('/usr/local/bin/ollama')) &&
    !(await exists('/usr/bin/ollama')) &&
    !(await system('cat', 'ollama.service').catch(() => ''))
  );
}
export async function observe(port: number): Promise<Hardware> {
  const own = port === 11434 && (await managed());
  const [mem, cpu, disk, serviceState, gpu] = await Promise.all([
    si.mem().catch(() => null),
    si.currentLoad().catch(() => null),
    statfs(process.env.OLLAMA_MODELS || (own ? '/var/lib/servermon-ollama' : '/')).catch(
      () => null
    ),
    port === 11434
      ? system('is-active', own ? service : 'ollama.service').catch((e) =>
          String(e.stdout || 'unknown').trim()
        )
      : 'unknown',
    cmd(
      'nvidia-smi',
      [
        '--query-gpu=name,utilization.gpu,memory.total,memory.used,temperature.gpu,power.draw',
        '--format=csv,noheader,nounits',
      ],
      3000
    ).catch(() => ''),
  ]);
  const cells = gpu.split('\n')[0].split(', ');
  const metric = (n: number, scale = 1) =>
    Number.isFinite(Number(cells[n])) ? Number(cells[n]) * scale : null;
  return {
    ram: mem?.total ?? null,
    available: mem?.available ?? null,
    cpu: cpu?.currentLoad ?? null,
    disk: disk ? disk.bavail * disk.bsize : null,
    service: serviceState,
    managed: own && privileged(),
    installable: port === 11434 && (await canInstall()),
    device: cells[0] || null,
    gpu: metric(1),
    vram: metric(2, MiB),
    used: metric(3, MiB),
    temp: metric(4),
    power: metric(5),
    release: version(),
    config: own
      ? (await text(drop))
          .split('\n')
          .filter((l) =>
            /^Environment="OLLAMA_(NUM_PARALLEL|MAX_LOADED_MODELS|CONTEXT_LENGTH|KEEP_ALIVE)=\d+m?"$/.test(
              l
            )
          )
          .join('\n')
      : '',
  };
}
async function switchBuild(path: string) {
  const temp = root + '/' + randomUUID();
  await symlink(path, temp);
  await rename(temp, root + '/current');
}
type Progress = (step: string) => void;
async function verifyService(expected?: string) {
  for (let n = 0; n < 20; n++) {
    const result = await fetch('http://127.0.0.1:11434/api/version', {
      signal: AbortSignal.timeout(1000),
      redirect: 'error',
      cache: 'no-store',
    })
      .then((r) => r.json())
      .catch(() => null);
    if (result?.version && (!expected || result.version === expected))
      return String(result.version);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Fault('Service readiness or installed version check failed', 502);
}
async function install(upgrade: boolean, progress: Progress) {
  if (!version() || (!upgrade && !(await canInstall())))
    throw new Fault('Check the pinned release and existing Ollama installation', 409);
  if (!upgrade) {
    const occupied = await import('node:net').then(
      ({ createServer }) =>
        new Promise<boolean>((resolve) => {
          const s = createServer();
          s.once('error', () => resolve(true));
          s.listen(11434, '127.0.0.1', () => s.close(() => resolve(false)));
        })
    );
    if (occupied) throw new Fault('Port 11434 is already occupied', 409);
  }
  progress('Downloading the pinned release over HTTPS');
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(root + '/release-');
  const file = dir + '/archive.tar.zst';
  const previous = await readlink(root + '/current').catch(() => '');
  try {
    await cmd(
      'curl',
      [
        '-q',
        '-fsSL',
        '--proto',
        '=https',
        '--proto-redir',
        '=https',
        '--max-time',
        '900',
        '-o',
        file,
        'https://github.com/ollama/ollama/releases/download/v' +
          version() +
          '/ollama-linux-' +
          (process.arch === 'arm64' ? 'arm64' : 'amd64') +
          '.tar.zst',
      ],
      910000
    );
    progress('Checking archive SHA-256');
    if (
      (await cmd('sha256sum', [file], 120000)).split(' ')[0] !== process.env.SERVERMON_OLLAMA_SHA256
    )
      throw new Fault('Archive checksum mismatch');
    progress('Extracting into a new release directory');
    await cmd('tar', ['--zstd', '--no-same-owner', '-xf', file, '-C', dir], 240000);
    await cmd('chmod', ['755', dir]);
    await access(dir + '/bin/ollama');
  } finally {
    await rm(file, { force: true });
  }
  progress('Activating the verified build');
  await switchBuild(dir);
  if (!upgrade)
    await writeFile(
      unit,
      [
        marker,
        '[Unit]',
        'Description=ServerMon Ollama',
        'After=network-online.target',
        '[Service]',
        'DynamicUser=yes',
        'StateDirectory=servermon-ollama',
        'WorkingDirectory=/var/lib/servermon-ollama',
        'Environment=HOME=/var/lib/servermon-ollama',
        'Environment=OLLAMA_HOST=127.0.0.1:11434',
        'Environment=OLLAMA_NO_CLOUD=1',
        'ExecStart=' + root + '/current/bin/ollama serve',
        'Restart=on-failure',
        '[Install]',
        'WantedBy=multi-user.target',
        '',
      ].join('\n'),
      { flag: 'wx' }
    );
  try {
    await system('daemon-reload');
    await system('enable', service);
    progress('Starting systemd service and checking the installed version');
    await system('restart', service);
    await verifyService(version());
  } catch (e) {
    if (previous) {
      progress('Restoring previous build');
      await switchBuild(previous);
      await system('restart', service);
    }
    throw e;
  }
}
export async function control(op: (typeof serviceOps)[number], input: Config, progress: Progress) {
  const config = instance.parse(input);
  if (!privileged() || config.port !== 11434 || (op !== 'install' && !(await managed())))
    throw new Fault('Service management unavailable', 403);
  if (op === 'install' || op === 'upgrade') return install(op === 'upgrade', progress);
  if (op === 'configure' || op === 'rollback') {
    await mkdir(unit + '.d', { recursive: true });
    const backup = drop + '.bak';
    if (op === 'rollback' && !(await exists(backup))) throw new Fault('No previous configuration');
    const before = await text(drop);
    const after = op === 'configure' ? serviceConfig(config) : await text(backup);
    if (before && !before.startsWith('[Service]\nEnvironment="OLLAMA_NUM_PARALLEL='))
      throw new Fault('The override has been edited outside ServerMon', 409);
    progress('Backing up the managed service override');
    await writeFile(backup, before);
    await writeFile(drop, after);
    try {
      await system('daemon-reload');
      await system('restart', service);
      await verifyService();
    } catch (e) {
      progress('Rolling back the service override');
      await writeFile(drop, before);
      await system('daemon-reload');
      await system('restart', service);
      throw e;
    }
  } else {
    await system(op, service);
    if (op !== 'stop') await verifyService();
  }
}
