import { isCurrentDomain, appHealthPath } from '@/modules/apps/routing';
import { spawn } from 'node:child_process';
import {
  access,
  cp,
  lstat,
  mkdir,
  readlink,
  readFile,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import type { CreateManagedAppInput } from '@/modules/apps/types';
import type { AppStageUpdate } from '@/modules/apps/types';
import {
  buildNginxConfig,
  buildSystemdUnit,
  createReleaseId,
  renderEnvFile,
  toSystemdServiceName,
} from './rendering';
import { renderStaticConfig, staticCommands } from './static';
import { resolveGitSubfolder, getAppRoot, getReleaseRoot } from './paths';
import { readProcessStartTime } from './process-evidence';
import { wrapCommandRunnerWithProcessTracking } from './process-tracking';
import { buildCertbotShellPrefix, isCertbotPythonConflict } from '@/lib/certbot-env';

export interface CommandSpawnInfo {
  pid: number;
  startTime: string | null;
}

export interface CommandRunRequest {
  command: string;
  cwd?: string;
  signal?: AbortSignal;
  onSpawn?: (info: CommandSpawnInfo) => void | Promise<void>;
}

export interface CommandRunResult {
  code: number;
  output: string;
}

export type CommandRunner = (request: CommandRunRequest) => Promise<CommandRunResult>;
export type HealthCheck = (
  url: string,
  options?: { signal?: AbortSignal }
) => Promise<{ ok: boolean; status?: number; error?: string }>;

export interface DeployNextJsAppOptions {
  assertOwnership?: () => Promise<void>;
  commitSha?: string;
  app: Omit<CreateManagedAppInput, 'sourcePath'> & {
    sourcePath: string;
    slug: string;
    status?: string;
    currentReleaseId?: string;
  };
  appsRoot?: string;
  systemdDir?: string;
  nginxAvailableDir?: string;
  nginxEnabledDir?: string;
  letsencryptLiveDir?: string;
  certbotRetryAttempts?: number;
  certbotRetryIntervalMs?: number;
  releaseId?: string;
  runAsUser?: string;
  healthCheckAttempts?: number;
  healthCheckIntervalMs?: number;
  commandRunner?: CommandRunner;
  healthCheck?: HealthCheck;
  signal?: AbortSignal;
  onProgress?: (entry: string) => void | Promise<void>;
  reportStage?: (update: AppStageUpdate) => Promise<void>;
}

export interface DeployNextJsAppResult {
  releaseId: string;
  status: 'active' | 'failed';
  logs: string[];
  error?: string;
}

const DEFAULT_SYSTEMD_DIR = '/etc/systemd/system';
const DEFAULT_NGINX_AVAILABLE_DIR = '/etc/nginx/sites-available';
const DEFAULT_NGINX_ENABLED_DIR = '/etc/nginx/sites-enabled';
const DEFAULT_LETSENCRYPT_LIVE_DIR = '/etc/letsencrypt/live';
const DEFAULT_CERTBOT_RETRY_ATTEMPTS = 3;
const DEFAULT_CERTBOT_RETRY_INTERVAL_MS = 10_000;

const EXCLUDED_SOURCE_NAMES = new Set([
  '.git',
  '.env',
  '.env.local',
  '.env.production',
  '.next',
  'node_modules',
  'dist',
  'build',
  '.turbo',
  '.cache',
]);

const INTERNAL_NEXT_ENV_KEYS = [
  'TURBOPACK',
  'NEXT_PRIVATE_TURBOPACK',
  'NEXT_PRIVATE_BUILD_WORKER',
  'NEXT_PRIVATE_DEBUG_CACHE',
];

function appCommandEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of INTERNAL_NEXT_ENV_KEYS) {
    delete env[key];
  }
  return env;
}

function abortMessage(signal?: AbortSignal): string {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason.message;
  if (typeof reason === 'string') return reason;
  return 'Operation aborted';
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  throw new Error(abortMessage(signal));
}

const rawCommandRunner: CommandRunner = async ({ command, cwd, signal, onSpawn }) => {
  if (signal?.aborted) {
    return { code: 1, output: abortMessage(signal) };
  }

  const child = spawn('/bin/sh', ['-lc', command], {
    cwd,
    detached: true,
    env: appCommandEnv(),
  });

  const killProcessGroup = (signalName: NodeJS.Signals) => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, signalName);
    } catch {
      try {
        child.kill(signalName);
      } catch {
        // Child already exited.
      }
    }
  };

  // Every child listener must be attached before any await: a fast command can
  // exit while onSpawn's bookkeeping writes are still in flight, and a close or
  // error event emitted before its listener is attached is lost, which left the
  // operation hanging until its deadline.
  const closed = new Promise<{ code: number | null; error?: Error }>((resolve) => {
    child.once('close', (code) => resolve({ code }));
    child.once('error', (error) => resolve({ code: 1, error }));
  });
  const output: string[] = [];
  child.stdout.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => output.push(chunk.toString()));

  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const abortHandler = () => {
    killProcessGroup('SIGTERM');
    killTimer = setTimeout(() => killProcessGroup('SIGKILL'), 5_000);
  };
  signal?.addEventListener('abort', abortHandler, { once: true });
  const cleanup = () => {
    signal?.removeEventListener('abort', abortHandler);
    if (killTimer) clearTimeout(killTimer);
  };

  if (onSpawn && child.pid) {
    await onSpawn({ pid: child.pid, startTime: readProcessStartTime(child.pid) });
    if (signal?.aborted) {
      killProcessGroup('SIGKILL');
      cleanup();
      return { code: 1, output: abortMessage(signal) };
    }
  }

  const result = await closed;
  if (signal?.aborted) killProcessGroup('SIGKILL');
  cleanup();
  if (result.error) return { code: 1, output: result.error.message };
  return { code: result.code ?? 1, output: output.join('') };
};

export const defaultCommandRunner: CommandRunner =
  wrapCommandRunnerWithProcessTracking(rawCommandRunner);

const defaultHealthCheck: HealthCheck = async (url, options) => {
  try {
    const timeoutSignal = AbortSignal.timeout(15_000);
    const signal = options?.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;
    const response = await fetch(url, { signal });
    return { ok: response.ok, status: response.status };
  } catch (error: unknown) {
    return { ok: false, error: error instanceof Error ? error.message : 'Health check failed' };
  }
};

async function shouldCopyStaticFile(src: string): Promise<boolean> {
  const name = path.basename(src);
  if ((name.startsWith('.') && name !== '.well-known') || name === 'node_modules') return false;
  const stats = await lstat(src);
  return stats.isFile() || stats.isDirectory();
}

function shouldCopySource(src: string): boolean {
  return !EXCLUDED_SOURCE_NAMES.has(path.basename(src));
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function readCurrentTarget(currentPath: string): Promise<string | undefined> {
  try {
    const stat = await lstat(currentPath);
    if (!stat.isSymbolicLink()) return undefined;
    return readlink(currentPath);
  } catch {
    return undefined;
  }
}

async function replaceSymlink(linkPath: string, target: string): Promise<void> {
  const tempLink = `${linkPath}.tmp-${process.pid}-${Date.now()}`;
  await symlink(target, tempLink);
  await rm(linkPath, { recursive: true, force: true });
  await rename(tempLink, linkPath);
}

async function ensureNginxEnabled(availablePath: string, enabledPath: string): Promise<void> {
  if (await pathExists(enabledPath)) return;
  await symlink(availablePath, enabledPath);
}

async function pushLog(
  logs: string[],
  entry: string,
  onProgress?: (entry: string) => void | Promise<void>
): Promise<void> {
  logs.push(entry);
  await onProgress?.(entry);
}

async function runOrThrow(
  commandRunner: CommandRunner,
  command: string,
  logs: string[],
  cwd?: string,
  onProgress?: (entry: string) => void | Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  throwIfAborted(signal);
  await pushLog(logs, `$ ${command}`, onProgress);
  const result = await commandRunner({ command, cwd, signal });
  throwIfAborted(signal);
  if (result.output.trim()) await pushLog(logs, result.output.trim(), onProgress);
  if (result.code !== 0) {
    throw new Error(`Command failed: ${command}\n${result.output}`.trim());
  }
}

function buildCertbotCommand(domain: string): string {
  return [
    'certbot',
    '--nginx',
    `-d ${domain}`,
    '--non-interactive',
    '--agree-tos',
    '--redirect',
    '--register-unsafely-without-email',
  ].join(' ');
}

function certbotIsAlreadyRunning(output: string): boolean {
  return /another instance of certbot is already running/i.test(output);
}

async function runCertbotOrThrow({
  commandRunner,
  command,
  logs,
  retryAttempts,
  retryIntervalMs,
  onProgress,
  signal,
}: {
  commandRunner: CommandRunner;
  command: string;
  logs: string[];
  retryAttempts: number;
  retryIntervalMs: number;
  onProgress?: (entry: string) => void | Promise<void>;
  signal?: AbortSignal;
}): Promise<void> {
  const attempts = Math.max(1, retryAttempts);
  let activeCommand = command;
  let pythonFallbackTried = false;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    throwIfAborted(signal);
    await pushLog(logs, `$ ${activeCommand}`, onProgress);
    const result = await commandRunner({ command: activeCommand, signal });
    throwIfAborted(signal);
    if (result.output.trim()) await pushLog(logs, result.output.trim(), onProgress);
    if (result.code === 0) return;

    if (!pythonFallbackTried && isCertbotPythonConflict(result.output)) {
      const prefix = buildCertbotShellPrefix();
      if (prefix) {
        pythonFallbackTried = true;
        activeCommand = `${prefix} ${command}`;
        await pushLog(
          logs,
          'Certbot hit a system Python OpenSSL/cryptography conflict; retrying with system dist-packages PYTHONPATH',
          onProgress
        );
        attempt -= 1;
        continue;
      }
    }

    if (attempt < attempts && certbotIsAlreadyRunning(result.output)) {
      await pushLog(
        logs,
        `Certbot is already running; retrying in ${retryIntervalMs}ms (attempt ${
          attempt + 1
        }/${attempts})`,
        onProgress
      );
      await sleep(retryIntervalMs, signal);
      continue;
    }

    throw new Error(`Command failed: ${command}\n${result.output}`.trim());
  }
}

function letsEncryptCertificatePaths(domain: string, liveDir: string) {
  const certificateRoot = path.join(liveDir, domain);
  return {
    certificatePath: path.join(certificateRoot, 'fullchain.pem'),
    certificateKeyPath: path.join(certificateRoot, 'privkey.pem'),
  };
}

async function hasLetsEncryptCertificate(domain: string, liveDir: string): Promise<boolean> {
  const paths = letsEncryptCertificatePaths(domain, liveDir);
  const [hasCertificate, hasKey] = await Promise.all([
    pathExists(paths.certificatePath),
    pathExists(paths.certificateKeyPath),
  ]);
  return hasCertificate && hasKey;
}

function healthUrl(port: number, healthCheckPath?: string): string {
  const normalizedPath = healthCheckPath?.startsWith('/') ? healthCheckPath : '/';
  return `http://127.0.0.1:${port}${normalizedPath}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(abortMessage(signal)));
      return;
    }
    const cleanup = () => signal?.removeEventListener('abort', abortHandler);
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const abortHandler = () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error(abortMessage(signal)));
    };
    signal?.addEventListener('abort', abortHandler, { once: true });
  });
}

async function waitForHealthy({
  url,
  healthCheck,
  logs,
  attempts,
  intervalMs,
  onProgress,
  signal,
}: {
  url: string;
  healthCheck: HealthCheck;
  logs: string[];
  attempts: number;
  intervalMs: number;
  onProgress?: (entry: string) => void | Promise<void>;
  signal?: AbortSignal;
}): Promise<void> {
  let lastFailure = 'Health check failed';

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    throwIfAborted(signal);
    const checked = await healthCheck(url, { signal });
    throwIfAborted(signal);
    if (checked.ok) {
      await pushLog(logs, 'Health check passed', onProgress);
      return;
    }

    lastFailure =
      checked.error || `Health check failed${checked.status ? ` with ${checked.status}` : ''}`;
    if (attempt < attempts) {
      await pushLog(
        logs,
        `Health check attempt ${attempt}/${attempts} failed: ${lastFailure}`,
        onProgress
      );
      await sleep(intervalMs, signal);
    }
  }

  throw new Error(lastFailure);
}

export async function deployNextJsApp({
  app,
  appsRoot,
  systemdDir = DEFAULT_SYSTEMD_DIR,
  nginxAvailableDir = DEFAULT_NGINX_AVAILABLE_DIR,
  nginxEnabledDir = DEFAULT_NGINX_ENABLED_DIR,
  letsencryptLiveDir = DEFAULT_LETSENCRYPT_LIVE_DIR,
  certbotRetryAttempts = DEFAULT_CERTBOT_RETRY_ATTEMPTS,
  certbotRetryIntervalMs = DEFAULT_CERTBOT_RETRY_INTERVAL_MS,
  releaseId = createReleaseId(),
  runAsUser,
  healthCheckAttempts = 12,
  healthCheckIntervalMs = 2_000,
  commandRunner = defaultCommandRunner,
  healthCheck = defaultHealthCheck,
  signal,
  onProgress,
  reportStage,
  assertOwnership,
  commitSha,
}: DeployNextJsAppOptions): Promise<DeployNextJsAppResult> {
  const logs: string[] = [];
  const appRoot = getAppRoot(app.slug, appsRoot);
  const releaseRoot = getReleaseRoot(app.slug, releaseId, appsRoot);
  const sourceRoot = path.join(releaseRoot, 'source');
  const currentPath = path.join(appRoot, 'current');
  const serviceName = toSystemdServiceName(app.slug);
  const previousCurrentTarget = await readCurrentTarget(currentPath);
  let serviceRestarted = false;
  let activeStage: AppStageUpdate['phase'] = 'stage';
  const stage = async (update: AppStageUpdate) => {
    if (update.state === 'started') activeStage = update.phase;
    await reportStage?.(update);
  };

  try {
    await stage({ phase: 'stage', state: 'started', message: 'Preparing release' });
    await pushLog(logs, `Creating release ${releaseId}`, onProgress);
    await mkdir(sourceRoot, { recursive: true });
    const isStatic = app.templateId === 'static';
    const source =
      app.sourceType === 'git' && app.gitSubfolder
        ? await resolveGitSubfolder(app.sourcePath, app.gitSubfolder)
        : app.sourcePath;
    await cp(source, sourceRoot, {
      recursive: true,
      filter: (file) =>
        file === source || (isStatic ? shouldCopyStaticFile(file) : shouldCopySource(file)),
    });
    if (isStatic) {
      if (
        !(await pathExists(path.join(sourceRoot, 'index.html'))) ||
        !(await lstat(path.join(sourceRoot, 'index.html'))).isFile()
      ) {
        throw new Error('Static WebApp requires index.html in the selected folder');
      }
      await writeFile(
        path.join(releaseRoot, 'static.conf'),
        renderStaticConfig(app.port, isCurrentDomain(app.domain) ? releaseId : undefined),
        'utf8'
      );
    }

    await writeFile(
      path.join(releaseRoot, 'env'),
      renderEnvFile(app.envVars ?? {}, app.port),
      'utf8'
    );
    await writeFile(
      path.join(releaseRoot, 'deploy.json'),
      `${JSON.stringify(
        {
          app: app.slug,
          domain: app.domain,
          port: app.port,
          releaseId,
          commitSha,
          createdAt: new Date().toISOString(),
        },
        null,
        2
      )}\n`,
      'utf8'
    );
    await stage({ phase: 'stage', state: 'completed', message: 'Release prepared' });

    if (isStatic) {
      await stage({
        phase: 'install',
        state: 'skipped',
        message: 'Static files need no dependencies',
      });
      await stage({ phase: 'build', state: 'skipped', message: 'Using prebuilt static files' });
    } else {
      await stage({ phase: 'install', state: 'started', message: 'Installing dependencies' });
      await runOrThrow(commandRunner, app.commands.install, logs, sourceRoot, onProgress, signal);
      await stage({ phase: 'install', state: 'completed', message: 'Dependencies installed' });
      await stage({ phase: 'build', state: 'started', message: 'Building application' });
      await runOrThrow(commandRunner, app.commands.build, logs, sourceRoot, onProgress, signal);
      if (isCurrentDomain(app.domain)) {
        const routes = await readFile(
          path.join(sourceRoot, '.next', 'routes-manifest.json'),
          'utf8'
        )
          .then((raw) => JSON.parse(raw))
          .catch(() => null);
        if (routes?.basePath !== app.domain)
          throw new Error(
            'Set Next.js basePath to ' + app.domain + ' in next.config before deploying'
          );
      }
      await stage({ phase: 'build', state: 'completed', message: 'Application built' });
    }

    await stage({ phase: 'activate', state: 'started', message: 'Activating release' });
    await mkdir(systemdDir, { recursive: true });
    signal?.throwIfAborted();
    await assertOwnership?.();
    const currentDomain = isCurrentDomain(app.domain);
    if (!currentDomain) {
      await mkdir(nginxAvailableDir, { recursive: true });
      await mkdir(nginxEnabledDir, { recursive: true });
    }

    await writeFile(
      path.join(systemdDir, serviceName),
      buildSystemdUnit({
        appSlug: app.slug,
        appRoot,
        localOnly: currentDomain && !isStatic,
        command: isStatic ? staticCommands.start : app.commands.start,
        runAsUser,
        port: app.port,
      }),
      'utf8'
    );

    await replaceSymlink(currentPath, releaseRoot);
    await runOrThrow(commandRunner, 'systemctl daemon-reload', logs, undefined, onProgress, signal);
    await runOrThrow(
      commandRunner,
      `systemctl enable ${serviceName}`,
      logs,
      undefined,
      onProgress,
      signal
    );
    await runOrThrow(
      commandRunner,
      `systemctl restart ${serviceName}`,
      logs,
      undefined,
      onProgress,
      signal
    );
    serviceRestarted = true;
    await stage({ phase: 'activate', state: 'completed', message: 'Release activated' });

    await stage({ phase: 'health', state: 'started', message: 'Checking application health' });
    await waitForHealthy({
      url: healthUrl(app.port, appHealthPath(app)),
      healthCheck,
      logs,
      attempts: healthCheckAttempts,
      intervalMs: healthCheckIntervalMs,
      onProgress,
      signal,
    });
    await stage({ phase: 'health', state: 'completed', message: 'Health check passed' });

    await stage({ phase: 'routing', state: 'started', message: 'Updating routing' });
    if (currentDomain) {
      await stage({ phase: 'routing', state: 'completed', message: 'Serving at ' + app.domain });
      await stage({ phase: 'tls', state: 'skipped', message: 'Using ServerMon TLS settings' });
    } else {
      const nginxAvailablePath = path.join(nginxAvailableDir, app.domain);
      signal?.throwIfAborted();
      await assertOwnership?.();
      const nginxEnabledPath = path.join(nginxEnabledDir, app.domain);
      const existingTlsCertificate = app.tlsEnabled
        ? await hasLetsEncryptCertificate(app.domain, letsencryptLiveDir)
        : false;
      const tls = existingTlsCertificate
        ? letsEncryptCertificatePaths(app.domain, letsencryptLiveDir)
        : undefined;

      await writeFile(
        nginxAvailablePath,
        buildNginxConfig({ domain: app.domain, port: app.port, tls }),
        'utf8'
      );
      await ensureNginxEnabled(nginxAvailablePath, nginxEnabledPath);
      await runOrThrow(commandRunner, 'nginx -t', logs, undefined, onProgress, signal);
      await runOrThrow(commandRunner, 'nginx -s reload', logs, undefined, onProgress, signal);
      await stage({ phase: 'routing', state: 'completed', message: 'Routing updated' });

      if (app.tlsEnabled) {
        await stage({ phase: 'tls', state: 'started', message: 'Configuring TLS' });
        if (existingTlsCertificate) {
          await pushLog(
            logs,
            `Existing TLS certificate found for ${app.domain}; skipping certbot`,
            onProgress
          );
        } else {
          await runCertbotOrThrow({
            commandRunner,
            command: buildCertbotCommand(app.domain),
            logs,
            retryAttempts: certbotRetryAttempts,
            retryIntervalMs: certbotRetryIntervalMs,
            onProgress,
            signal,
          });
          await runOrThrow(commandRunner, 'nginx -t', logs, undefined, onProgress, signal);
          await runOrThrow(commandRunner, 'nginx -s reload', logs, undefined, onProgress, signal);
        }
        await stage({ phase: 'tls', state: 'completed', message: 'TLS configured' });
      } else {
        await stage({ phase: 'tls', state: 'skipped', message: 'TLS is disabled' });
      }
    }
    await stage({ phase: 'finalize', state: 'started', message: 'Finalizing deployment' });
    signal?.throwIfAborted();
    await assertOwnership?.();
    await writeFile(
      path.join(releaseRoot, 'success.json'),
      JSON.stringify({
        releaseId,
        commitSha,
        basePath: currentDomain && !isStatic ? app.domain : undefined,
        gitSubfolder: app.gitSubfolder,
        completedAt: new Date().toISOString(),
      }),
      'utf8'
    );
    await stage({ phase: 'finalize', state: 'completed', message: 'Deployment finalized' });
    return { releaseId, status: 'active', logs };
  } catch (error: unknown) {
    // Ownership loss forbids compensating host mutations too. Recovery inspects the current release.
    if (signal?.aborted) throw error;
    const message = error instanceof Error ? error.message : 'Deployment failed';
    try {
      await stage({ phase: activeStage, state: 'failed', message });
    } catch {
      // Stage telemetry must never obscure the deployment failure or recovery path.
    }
    if (previousCurrentTarget) {
      await replaceSymlink(currentPath, previousCurrentTarget);
      if (serviceRestarted) {
        const rollbackRestart = await commandRunner({
          command: `systemctl restart ${serviceName}`,
        });
        await pushLog(logs, `$ systemctl restart ${serviceName}`, onProgress);
        if (rollbackRestart.output.trim()) {
          await pushLog(logs, rollbackRestart.output.trim(), onProgress);
        }
      }
    } else {
      await unlink(currentPath).catch(() => undefined);
    }

    await pushLog(logs, `ERROR: ${message}`, onProgress);
    return { releaseId, status: 'failed', logs, error: message };
  }
}
