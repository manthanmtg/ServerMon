import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { createLogger } from '@/lib/logger';
import { existsSync, openSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, open, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import type {
  LocalAutoUpdateTarget,
  LocalUpdateLaunchResult,
  LocalUpdateReadiness,
  ProcessIdentity,
  ServermonAgentStatus,
  UpdateRunStatus,
  UpdateRunTrigger,
  UpdateRunType,
} from '@/types/updates';
import { buildAgentUpdateShell } from '@/lib/fleet/agentUpdateCommand';
import { isValidUpdateRunId, normalizeUpdateRunId } from '@/lib/updates/run-id';

export { isValidUpdateRunId, normalizeUpdateRunId };

const execFileAsync = promisify(execFile);
const log = createLogger('system-update-service');
const MAX_OUTPUT_BYTES = 128 * 1024;
const ADMISSION_TIMEOUT_MS = 5000;
const ADMISSION_POLL_INTERVAL_MS = 50;
const AGENT_SERVICE_NAME = 'servermon-agent.service';
const DEFAULT_AGENT_REPO_DIR = '/opt/servermon-agent/source';
const AGENT_METADATA_FILE = '/etc/servermon-agent/install.env';
const DEFAULT_ENV_FILE = '/etc/servermon/env';

interface AdmissionSidecar {
  runId: string;
  admitted: boolean;
  reason?: string;
  admittedAt?: string;
  recordedAt?: string;
  wrapperIdentity?: ProcessIdentity;
}

interface OutcomeSidecar {
  runId: string;
  status: 'completed' | 'failed';
  exitCode: number;
  finishedAt: string;
}

interface AgentInstallMetadata {
  installMode?: 'release' | 'source' | 'unknown';
  versionTarget?: string;
  appDir?: string;
}

class SystemUpdateService {
  private static instance: SystemUpdateService;
  private UPDATE_LOG_DIR = process.env.UPDATE_LOG_DIR || '/var/log/servermon_update';
  private MAX_TRACKED_RUNS = 50;
  private LOG_PREFIX = 'servermon_update_';
  private systemdRunAvailable: boolean | null = null;
  private activeRuns = new Map<
    string,
    UpdateRunStatus & { logFile: string; metadataFile: string }
  >();

  private constructor() {
    // checkSystemdRun is called lazily by triggerUpdate/triggerSystemPackageUpdate
  }

  public static getInstance(): SystemUpdateService {
    if (!SystemUpdateService.instance) {
      SystemUpdateService.instance = new SystemUpdateService();
    }
    return SystemUpdateService.instance;
  }

  private async checkSystemdRun(): Promise<boolean> {
    if (this.systemdRunAvailable !== null) return this.systemdRunAvailable;
    try {
      await execFileAsync('systemd-run', ['--version'], { timeout: 3000 });
      this.systemdRunAvailable = true;
      log.info('systemd-run available');
    } catch {
      this.systemdRunAvailable = false;
      log.info('systemd-run not available');
    }
    return this.systemdRunAvailable;
  }

  private isProcessRunning(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  private async readBootId(): Promise<string | undefined> {
    try {
      const raw = await readFile('/proc/sys/kernel/random/boot_id', 'utf-8');
      const trimmed = raw.trim();
      return trimmed || undefined;
    } catch {
      return undefined;
    }
  }

  private async readStartTimeTicks(pid: number): Promise<string | undefined> {
    try {
      const raw = await readFile(`/proc/${pid}/stat`, 'utf-8');
      const idx = raw.lastIndexOf(')');
      if (idx < 0) return undefined;
      const fields = raw
        .slice(idx + 1)
        .trim()
        .split(/\s+/);
      return fields[19] || undefined;
    } catch {
      return undefined;
    }
  }

  private async readProcessIdentity(pid: number): Promise<ProcessIdentity> {
    const [bootId, startTimeTicks] = await Promise.all([
      this.readBootId(),
      this.readStartTimeTicks(pid),
    ]);
    return {
      pid,
      ...(startTimeTicks ? { startTimeTicks } : {}),
      ...(bootId ? { bootId } : {}),
    };
  }

  private async isProcessIdentityLive(identity?: ProcessIdentity): Promise<boolean> {
    if (!identity || identity.pid <= 0) return false;
    if (!this.isProcessRunning(identity.pid)) return false;

    if (identity.bootId) {
      const currentBootId = await this.readBootId();
      if (currentBootId && currentBootId !== identity.bootId) {
        return false;
      }
    }

    if (identity.startTimeTicks) {
      const currentTicks = await this.readStartTimeTicks(identity.pid);
      if (!currentTicks || currentTicks !== identity.startTimeTicks) {
        return false;
      }
    }

    return true;
  }

  private async writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
    const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
    await writeFile(tempPath, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    await rename(tempPath, filePath);
  }

  private async readJsonSidecar<T>(filePath: string): Promise<T | null> {
    try {
      if (!existsSync(filePath)) return null;
      const raw = await readFile(filePath, 'utf-8');
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  private async ensureManagedLogDir(): Promise<string> {
    if (!existsSync(this.UPDATE_LOG_DIR)) {
      await mkdir(this.UPDATE_LOG_DIR, { recursive: true, mode: 0o750 });
    }
    return this.UPDATE_LOG_DIR;
  }

  private getManagedWrapperPath(): string | null {
    const candidates = [
      join(process.cwd(), 'scripts', 'run-managed-update.sh'),
      join(
        process.env.SERVERMON_REPO_DIR || '/opt/servermon/repo',
        'scripts',
        'run-managed-update.sh'
      ),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  private async ensureLogDir(): Promise<string> {
    try {
      if (!existsSync(this.UPDATE_LOG_DIR)) {
        await mkdir(this.UPDATE_LOG_DIR, { recursive: true, mode: 0o755 });
      }
      return this.UPDATE_LOG_DIR;
    } catch (err) {
      log.warn(`Falling back to tmp due to: ${err}`);
      return tmpdir();
    }
  }

  private async pruneOldRuns(logDir: string): Promise<void> {
    try {
      const files = await readdir(logDir);
      const metadataFiles = files.filter(
        (f) =>
          f.startsWith(this.LOG_PREFIX) &&
          f.endsWith('.json') &&
          !f.endsWith('.admission.json') &&
          !f.endsWith('.outcome.json')
      );
      if (metadataFiles.length <= this.MAX_TRACKED_RUNS) return;

      const candidates: Array<{ name: string; mtime: number }> = [];
      for (const f of metadataFiles) {
        let isRunning = false;
        try {
          const raw = await readFile(join(logDir, f), 'utf-8');
          const parsed = JSON.parse(raw) as Partial<UpdateRunStatus>;
          isRunning = parsed.status === 'running';
        } catch {
          isRunning = false;
        }
        if (isRunning) continue;
        const s = await stat(join(logDir, f));
        candidates.push({ name: f, mtime: s.mtime.getTime() });
      }

      const terminalCount = candidates.length;
      const runningCount = metadataFiles.length - terminalCount;
      const maxTerminal = Math.max(0, this.MAX_TRACKED_RUNS - runningCount);
      if (terminalCount <= maxTerminal) return;

      candidates.sort((a, b) => a.mtime - b.mtime);
      const toDelete = candidates.slice(0, terminalCount - maxTerminal);

      for (const item of toDelete) {
        const base = item.name.replace('.json', '');
        await unlink(join(logDir, `${base}.json`)).catch(() => {});
        await unlink(join(logDir, `${base}.log`)).catch(() => {});
        for (const sidecar of ['.admission.json', '.outcome.json']) {
          const sidecarName = `${base}${sidecar}`;
          if (files.includes(sidecarName)) {
            await unlink(join(logDir, sidecarName)).catch(() => {});
          }
        }
      }
    } catch (err) {
      log.error('Failed to prune old runs', err);
    }
  }

  private serializeRunMetadata(run: UpdateRunStatus): UpdateRunStatus {
    return {
      runId: run.runId,
      timestamp: run.timestamp,
      type: run.type,
      trigger: run.trigger,
      status: run.status,
      pid: run.pid,
      exitCode: run.exitCode,
      startedAt: run.startedAt,
      ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
      ...(run.managed ? { managed: run.managed } : {}),
      ...(run.admissionState ? { admissionState: run.admissionState } : {}),
      ...(run.launcherIdentity ? { launcherIdentity: run.launcherIdentity } : {}),
      ...(run.wrapperIdentity ? { wrapperIdentity: run.wrapperIdentity } : {}),
    };
  }

  private async reconcileRun(
    metadata: UpdateRunStatus,
    logDir: string,
    metadataPath: string,
    logPath: string
  ): Promise<UpdateRunStatus> {
    let changed = false;
    const basePrefix = `${this.LOG_PREFIX}${metadata.runId}`;
    const admissionPath = join(logDir, `${basePrefix}.admission.json`);
    const outcomePath = join(logDir, `${basePrefix}.outcome.json`);

    if (metadata.managed) {
      const admission = await this.readJsonSidecar<AdmissionSidecar>(admissionPath);
      if (admission) {
        if (!admission.admitted && metadata.admissionState !== 'rejected') {
          metadata.admissionState = 'rejected';
          metadata.status = 'failed';
          metadata.finishedAt =
            admission.recordedAt ?? metadata.finishedAt ?? new Date().toISOString();
          changed = true;
        } else if (admission.admitted && metadata.admissionState !== 'admitted') {
          metadata.admissionState = 'admitted';
          if (admission.wrapperIdentity) {
            metadata.wrapperIdentity = admission.wrapperIdentity;
            metadata.pid = admission.wrapperIdentity.pid;
          }
          changed = true;
        }
      }

      const outcome = await this.readJsonSidecar<OutcomeSidecar>(outcomePath);
      if (outcome && typeof outcome.exitCode === 'number') {
        const targetStatus = outcome.exitCode === 0 ? 'completed' : 'failed';
        if (
          metadata.status !== targetStatus ||
          metadata.exitCode !== outcome.exitCode ||
          !metadata.finishedAt
        ) {
          metadata.status = targetStatus;
          metadata.exitCode = outcome.exitCode;
          metadata.finishedAt =
            outcome.finishedAt || metadata.finishedAt || new Date().toISOString();
          changed = true;
        }
      } else if (metadata.status === 'running' && metadata.admissionState !== 'rejected') {
        const startedMs = new Date(metadata.startedAt).getTime();
        const withinAdmissionWindow =
          Number.isFinite(startedMs) && Date.now() - startedMs <= ADMISSION_TIMEOUT_MS;

        if (metadata.admissionState === 'admitted') {
          const live = await this.isProcessIdentityLive(metadata.wrapperIdentity);
          if (!live) {
            const recheckOutcome = await this.readJsonSidecar<OutcomeSidecar>(outcomePath);
            if (recheckOutcome && typeof recheckOutcome.exitCode === 'number') {
              metadata.status = recheckOutcome.exitCode === 0 ? 'completed' : 'failed';
              metadata.exitCode = recheckOutcome.exitCode;
              metadata.finishedAt =
                recheckOutcome.finishedAt || metadata.finishedAt || new Date().toISOString();
            } else {
              metadata.status = 'unknown';
              metadata.exitCode = null;
              metadata.finishedAt = new Date().toISOString();
            }
            changed = true;
          }
        } else if (!withinAdmissionWindow) {
          const live = await this.isProcessIdentityLive(metadata.launcherIdentity);
          if (!live) {
            const recheckAdmission = await this.readJsonSidecar<AdmissionSidecar>(admissionPath);
            const recheckOutcome = await this.readJsonSidecar<OutcomeSidecar>(outcomePath);
            if (recheckOutcome && typeof recheckOutcome.exitCode === 'number') {
              metadata.status = recheckOutcome.exitCode === 0 ? 'completed' : 'failed';
              metadata.exitCode = recheckOutcome.exitCode;
              metadata.finishedAt =
                recheckOutcome.finishedAt || metadata.finishedAt || new Date().toISOString();
              changed = true;
            } else if (recheckAdmission && !recheckAdmission.admitted) {
              metadata.admissionState = 'rejected';
              metadata.status = 'failed';
              metadata.finishedAt =
                recheckAdmission.recordedAt ?? metadata.finishedAt ?? new Date().toISOString();
              changed = true;
            } else {
              metadata.status = 'unknown';
              metadata.exitCode = null;
              metadata.finishedAt = new Date().toISOString();
              changed = true;
            }
          }
        }
      }
    } else if (
      metadata.status === 'running' &&
      metadata.pid > 0 &&
      !this.isProcessRunning(metadata.pid)
    ) {
      metadata.status = 'completed';
      changed = true;
      if (existsSync(logPath)) {
        try {
          const s = await stat(logPath);
          metadata.finishedAt = s.mtime.toISOString();
        } catch {
          metadata.finishedAt = new Date().toISOString();
        }
      } else {
        metadata.finishedAt = new Date().toISOString();
      }
    } else if (metadata.status === 'completed' && metadata.finishedAt && existsSync(logPath)) {
      try {
        const s = await stat(logPath);
        const storedFinished = new Date(metadata.finishedAt).getTime();
        const logMtime = s.mtime.getTime();
        if (storedFinished - logMtime > 60000) {
          metadata.finishedAt = s.mtime.toISOString();
          changed = true;
        }
      } catch {
        /* ignore */
      }
    }

    if (changed) {
      try {
        await writeFile(metadataPath, JSON.stringify(this.serializeRunMetadata(metadata), null, 2));
      } catch {
        /* ignore */
      }
    }

    return metadata;
  }

  public async listUpdateRuns(): Promise<UpdateRunStatus[]> {
    const logDir = await this.ensureLogDir();
    try {
      const files = await readdir(logDir);
      const metadataFiles = files.filter(
        (f) =>
          f.startsWith(this.LOG_PREFIX) &&
          f.endsWith('.json') &&
          !f.endsWith('.admission.json') &&
          !f.endsWith('.outcome.json')
      );

      const runs = await Promise.all(
        metadataFiles.map(async (f) => {
          try {
            const metadataPath = join(logDir, f);
            const content = await readFile(metadataPath, 'utf-8');
            const metadata = JSON.parse(content) as UpdateRunStatus;
            const logFile = f.replace('.json', '.log');
            const logPath = join(logDir, logFile);
            const reconciled = await this.reconcileRun(metadata, logDir, metadataPath, logPath);
            if (reconciled.admissionState === 'rejected') {
              return null;
            }
            return reconciled;
          } catch {
            return null;
          }
        })
      );

      const runMap = new Map<string, UpdateRunStatus>();
      runs.forEach((r) => {
        if (r) runMap.set(r.runId, r);
      });
      this.activeRuns.forEach((r) => {
        if (r.admissionState !== 'rejected') {
          runMap.set(r.runId, this.serializeRunMetadata(r));
        }
      });

      return Array.from(runMap.values()).sort((a, b) => {
        const timeDiff = new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime();
        if (timeDiff !== 0) return timeDiff;
        return b.runId.localeCompare(a.runId);
      });
    } catch (err) {
      log.error('Failed to list update runs', err);
      return [];
    }
  }

  public async getUpdateRunDetails(runId: string): Promise<UpdateRunStatus | null> {
    if (!runId || runId.includes('..') || runId.includes('/') || runId.includes('\\')) {
      return null;
    }
    const logDir = await this.ensureLogDir();
    const fullId = runId.startsWith(this.LOG_PREFIX) ? runId : `${this.LOG_PREFIX}${runId}`;
    const metadataPath = join(logDir, `${fullId}.json`);
    const logPath = join(logDir, `${fullId}.log`);

    let run: (UpdateRunStatus & { logFile?: string; metadataFile?: string }) | null = null;
    const active = this.activeRuns.get(runId);

    if (active) {
      run = active;
    } else {
      try {
        if (!existsSync(metadataPath)) return null;
        const content = await readFile(metadataPath, 'utf-8');
        run = JSON.parse(content) as UpdateRunStatus;
      } catch (_err) {
        log.error(`Failed to read metadata for ${runId}`, _err);
        return null;
      }
    }

    if (!run) return null;

    run = await this.reconcileRun(run, logDir, metadataPath, logPath);

    try {
      if (existsSync(logPath)) {
        let logData = await readFile(logPath, 'utf-8');
        if (logData.length > MAX_OUTPUT_BYTES) {
          logData = logData.slice(0, MAX_OUTPUT_BYTES) + '\n... [truncated]';
        }
        run.logContent = logData;
      }
    } catch (err) {
      log.warn(`Failed to read log for ${runId}`, err);
    }

    return run;
  }

  public async getUpdateRunLogs(
    runId: string,
    maxBytes = MAX_OUTPUT_BYTES
  ): Promise<{ run: UpdateRunStatus; output: string; truncated: boolean } | null> {
    if (!runId || runId.includes('..') || runId.includes('/') || runId.includes('\\')) {
      return null;
    }
    const logDir = await this.ensureLogDir();
    const fullId = runId.startsWith(this.LOG_PREFIX) ? runId : `${this.LOG_PREFIX}${runId}`;
    const metadataPath = join(logDir, `${fullId}.json`);
    const logPath = join(logDir, `${fullId}.log`);

    let run: UpdateRunStatus | null = null;
    const active = this.activeRuns.get(runId);
    if (active) {
      run = active;
    } else if (existsSync(metadataPath)) {
      try {
        const content = await readFile(metadataPath, 'utf-8');
        run = JSON.parse(content) as UpdateRunStatus;
      } catch {
        return null;
      }
    }
    if (!run) return null;

    run = await this.reconcileRun(run, logDir, metadataPath, logPath);
    if (run.admissionState === 'rejected') {
      return null;
    }

    if (!existsSync(logPath)) {
      return { run, output: '', truncated: false };
    }

    const boundedMax = Math.max(1, Math.min(maxBytes, MAX_OUTPUT_BYTES));
    const handle = await open(logPath, 'r');
    try {
      const fileStat = await handle.stat();
      if (fileStat.size === 0) {
        return { run, output: '', truncated: false };
      }
      const truncated = fileStat.size > boundedMax;
      const bytesToRead = truncated ? boundedMax : fileStat.size;
      const offset = truncated ? fileStat.size - boundedMax : 0;
      const buffer = Buffer.alloc(bytesToRead);
      let totalRead = 0;
      while (totalRead < bytesToRead) {
        const { bytesRead } = await handle.read(
          buffer,
          totalRead,
          bytesToRead - totalRead,
          offset + totalRead
        );
        if (bytesRead === 0) break;
        totalRead += bytesRead;
      }
      let output = buffer.subarray(0, totalRead).toString('utf-8');
      if (truncated && output.startsWith('\uFFFD')) {
        output = output.replace(/^\uFFFD+/, '');
      }
      return { run, output, truncated };
    } finally {
      await handle.close();
    }
  }

  private async spawnTrackedRun(
    cmd: string,
    args: string[],
    env?: Record<string, string>,
    metadata: { type?: UpdateRunType; trigger?: UpdateRunTrigger; runId?: string } = {}
  ): Promise<{
    success: boolean;
    pid?: number;
    message: string;
    runId?: string;
    startedAt?: string;
  }> {
    const logDir = await this.ensureLogDir();
    const runIdBase = metadata.runId
      ? (normalizeUpdateRunId(metadata.runId) ?? metadata.runId.toLowerCase())
      : randomUUID().toLowerCase();
    const runId = `${this.LOG_PREFIX}${runIdBase}`;
    const timestamp = new Date().toISOString();
    const logFile = join(logDir, `${runId}.log`);
    const metadataFile = join(logDir, `${runId}.json`);

    try {
      const logFd = openSync(logFile, 'w');

      const child = spawn(cmd, args, {
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env, ...env },
      });

      closeSync(logFd);
      child.unref();

      if (child.pid) {
        const run: UpdateRunStatus & { logFile: string; metadataFile: string } = {
          runId: runIdBase,
          timestamp,
          type: metadata.type,
          trigger: metadata.trigger,
          status: 'running',
          pid: child.pid,
          exitCode: null,
          startedAt: timestamp,
          logFile,
          metadataFile,
        };

        const updateMetadata = async () => {
          try {
            await writeFile(
              metadataFile,
              JSON.stringify(
                {
                  runId: run.runId,
                  timestamp: run.timestamp,
                  type: run.type,
                  trigger: run.trigger,
                  status: run.status,
                  pid: run.pid,
                  exitCode: run.exitCode,
                  startedAt: run.startedAt,
                  finishedAt: run.finishedAt,
                },
                null,
                2
              )
            );
          } catch (_err) {
            log.error(`Metadata write fail for ${runId}`, _err);
          }
        };

        await updateMetadata();

        child.on('exit', async (code) => {
          run.status = code === 0 ? 'completed' : 'failed';
          run.exitCode = code;
          run.finishedAt = new Date().toISOString();
          await updateMetadata();
        });

        child.on('error', async (_err) => {
          run.status = 'failed';
          run.exitCode = -1;
          run.finishedAt = new Date().toISOString();
          await updateMetadata();
        });

        this.activeRuns.set(runIdBase, run);
        this.pruneOldRuns(logDir);

        return {
          success: true,
          pid: child.pid,
          message: 'Update triggered successfully',
          runId: runIdBase,
          startedAt: timestamp,
        };
      } else {
        throw new Error('Failed to get PID');
      }
    } catch (_err) {
      log.error('Failed to trigger update', _err);
      return { success: false, message: _err instanceof Error ? _err.message : 'Unknown error' };
    }
  }

  private async readServermonInstallMetadata(): Promise<{
    installMode: 'release' | 'source';
    versionTarget?: string;
    updateScript: string;
  }> {
    const scriptBase = process.env.SERVERMON_REPO_DIR || '/opt/servermon/repo';
    let envMode = process.env.SERVERMON_INSTALL_MODE;
    let envVersion = process.env.SERVERMON_VERSION_TARGET;
    if (!envMode && existsSync(DEFAULT_ENV_FILE)) {
      try {
        const raw = await readFile(DEFAULT_ENV_FILE, 'utf-8');
        for (const line of raw.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const idx = trimmed.indexOf('=');
          if (idx <= 0) continue;
          const key = trimmed.slice(0, idx).trim();
          const val = trimmed.slice(idx + 1).trim();
          if (key === 'SERVERMON_INSTALL_MODE' && !envMode) envMode = val;
          if (key === 'SERVERMON_VERSION_TARGET' && !envVersion) envVersion = val;
        }
      } catch {
        /* ignore */
      }
    }
    return {
      installMode: envMode === 'release' ? 'release' : 'source',
      versionTarget: envVersion || undefined,
      updateScript: `${scriptBase}/scripts/update-servermon.sh`,
    };
  }

  public async getLocalUpdateReadiness(
    target: LocalAutoUpdateTarget,
    options: { requireManaged?: boolean } = {}
  ): Promise<LocalUpdateReadiness> {
    const useSystemd = await this.checkSystemdRun();
    const wrapperPath = this.getManagedWrapperPath();
    const managedAvailable = useSystemd && Boolean(wrapperPath);

    if (target === 'servermon') {
      const appMeta = await this.readServermonInstallMetadata();
      const scriptExists = existsSync(appMeta.updateScript);
      if (!scriptExists) {
        return {
          target: 'servermon',
          ready: false,
          installed: true,
          state: 'unavailable',
          reason: `Update script not found at ${appMeta.updateScript}`,
          installMode: appMeta.installMode,
          versionTarget: appMeta.versionTarget,
          managedAvailable,
        };
      }
      if (options.requireManaged && !managedAvailable) {
        return {
          target: 'servermon',
          ready: false,
          installed: true,
          state: 'unavailable',
          reason: useSystemd
            ? 'Managed update wrapper script not found'
            : 'Managed updates require systemd-run on a Linux systemd installation',
          installMode: appMeta.installMode,
          versionTarget: appMeta.versionTarget,
          managedAvailable: false,
        };
      }
      return {
        target: 'servermon',
        ready: true,
        installed: true,
        state: 'ready',
        installMode: appMeta.installMode,
        versionTarget: appMeta.versionTarget,
        managedAvailable,
      };
    }

    const agent = await this.getServermonAgentStatus();
    if (!agent.installed) {
      return {
        target: 'agent',
        ready: false,
        installed: false,
        state: 'not-installed',
        reason: agent.message || 'servermon-agent service is not installed on this host',
        installMode: agent.installMode,
        versionTarget: agent.versionTarget,
        managedAvailable,
      };
    }
    if (!agent.updateSupported || !agent.repoDir) {
      return {
        target: 'agent',
        ready: false,
        installed: true,
        state: 'unavailable',
        reason: agent.message || 'ServerMon agent update is not available on this host',
        installMode: agent.installMode,
        versionTarget: agent.versionTarget,
        managedAvailable,
      };
    }
    if (options.requireManaged && !managedAvailable) {
      return {
        target: 'agent',
        ready: false,
        installed: true,
        state: 'unavailable',
        reason: useSystemd
          ? 'Managed update wrapper script not found'
          : 'Managed updates require systemd-run on a Linux systemd installation',
        installMode: agent.installMode,
        versionTarget: agent.versionTarget,
        managedAvailable: false,
      };
    }
    return {
      target: 'agent',
      ready: true,
      installed: true,
      state: 'ready',
      installMode: agent.installMode,
      versionTarget: agent.versionTarget,
      managedAvailable,
    };
  }

  private async spawnManagedRun(
    wrapperPath: string,
    updaterCmd: string,
    updaterArgs: string[],
    metadata: { type: UpdateRunType; trigger: UpdateRunTrigger; runId?: string }
  ): Promise<LocalUpdateLaunchResult> {
    const runId = metadata.runId
      ? (normalizeUpdateRunId(metadata.runId) ?? metadata.runId.toLowerCase())
      : randomUUID().toLowerCase();
    let logDir: string;
    try {
      logDir = await this.ensureManagedLogDir();
    } catch (err) {
      return {
        status: 'failed',
        success: false,
        runId,
        message: err instanceof Error ? err.message : 'Unable to prepare update directory',
      };
    }

    const fullId = `${this.LOG_PREFIX}${runId}`;
    const timestamp = new Date().toISOString();
    const logFile = join(logDir, `${fullId}.log`);
    const metadataFile = join(logDir, `${fullId}.json`);
    const admissionFile = join(logDir, `${fullId}.admission.json`);
    const outcomeFile = join(logDir, `${fullId}.outcome.json`);

    const initialRun: UpdateRunStatus = {
      runId,
      timestamp,
      type: metadata.type,
      trigger: metadata.trigger,
      status: 'running',
      pid: 0,
      exitCode: null,
      startedAt: timestamp,
      managed: true,
      admissionState: 'pending',
    };

    try {
      const handle = await open(metadataFile, 'wx', 0o600);
      try {
        await handle.writeFile(
          JSON.stringify(this.serializeRunMetadata(initialRun), null, 2) + '\n'
        );
      } finally {
        await handle.close();
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
        return {
          status: 'busy',
          success: false,
          runId,
          message: `Update run ID ${runId} already exists`,
        };
      }
      return {
        status: 'failed',
        success: false,
        runId,
        message: err instanceof Error ? err.message : 'Failed to reserve update run record',
      };
    }

    let logFd: number | undefined;
    try {
      logFd = openSync(logFile, 'w', 0o600);
      const args = [
        '--scope',
        '--quiet',
        '--',
        wrapperPath,
        logDir,
        runId,
        '--',
        updaterCmd,
        ...updaterArgs,
      ];

      const child = spawn('systemd-run', args, {
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env },
      });
      closeSync(logFd);
      logFd = undefined;
      child.unref();

      if (!child.pid) {
        initialRun.status = 'failed';
        initialRun.finishedAt = new Date().toISOString();
        await this.writeJsonAtomic(metadataFile, this.serializeRunMetadata(initialRun)).catch(
          () => {}
        );
        return {
          status: 'failed',
          success: false,
          runId,
          message: 'Failed to get PID from managed update launcher',
        };
      }

      initialRun.pid = child.pid;
      initialRun.launcherIdentity = await this.readProcessIdentity(child.pid);
      await this.writeJsonAtomic(metadataFile, this.serializeRunMetadata(initialRun));

      let childExited = false;
      let childExitCode: number | null = null;
      let childError: Error | null = null;

      child.once('exit', (code) => {
        childExited = true;
        childExitCode = code;
      });
      child.once('error', (err) => {
        childExited = true;
        childError = err;
      });

      const deadline = Date.now() + ADMISSION_TIMEOUT_MS;
      while (Date.now() < deadline) {
        const admission = await this.readJsonSidecar<AdmissionSidecar>(admissionFile);
        if (admission) {
          if (!admission.admitted) {
            initialRun.admissionState = 'rejected';
            initialRun.status = 'failed';
            initialRun.finishedAt = admission.recordedAt ?? new Date().toISOString();
            await this.writeJsonAtomic(metadataFile, this.serializeRunMetadata(initialRun)).catch(
              () => {}
            );
            return {
              status: 'busy',
              success: false,
              runId,
              message: 'Another managed update is already in progress',
            };
          }

          initialRun.admissionState = 'admitted';
          if (admission.wrapperIdentity) {
            initialRun.wrapperIdentity = admission.wrapperIdentity;
            initialRun.pid = admission.wrapperIdentity.pid;
          }
          await this.writeJsonAtomic(metadataFile, this.serializeRunMetadata(initialRun)).catch(
            () => {}
          );
          void this.pruneOldRuns(logDir);
          return {
            status: 'accepted',
            success: true,
            runId,
            target: metadata.type,
            pid: initialRun.pid,
            startedAt: timestamp,
            message: 'Update triggered successfully',
          };
        }

        if (childExited) {
          const finalAdmission = await this.readJsonSidecar<AdmissionSidecar>(admissionFile);
          const finalOutcome = await this.readJsonSidecar<OutcomeSidecar>(outcomeFile);
          if (finalAdmission && !finalAdmission.admitted) {
            initialRun.admissionState = 'rejected';
            initialRun.status = 'failed';
            initialRun.finishedAt = finalAdmission.recordedAt ?? new Date().toISOString();
            await this.writeJsonAtomic(metadataFile, this.serializeRunMetadata(initialRun)).catch(
              () => {}
            );
            return {
              status: 'busy',
              success: false,
              runId,
              message: 'Another managed update is already in progress',
            };
          }
          if (childExitCode === 75) {
            initialRun.admissionState = 'rejected';
            initialRun.status = 'failed';
            initialRun.finishedAt = new Date().toISOString();
            await this.writeJsonAtomic(metadataFile, this.serializeRunMetadata(initialRun)).catch(
              () => {}
            );
            return {
              status: 'busy',
              success: false,
              runId,
              message: 'Another managed update is already in progress',
            };
          }
          if (finalOutcome && typeof finalOutcome.exitCode === 'number') {
            initialRun.admissionState = 'admitted';
            initialRun.status = finalOutcome.exitCode === 0 ? 'completed' : 'failed';
            initialRun.exitCode = finalOutcome.exitCode;
            initialRun.finishedAt = finalOutcome.finishedAt;
            await this.writeJsonAtomic(metadataFile, this.serializeRunMetadata(initialRun)).catch(
              () => {}
            );
            void this.pruneOldRuns(logDir);
            return {
              status: 'accepted',
              success: true,
              runId,
              target: metadata.type,
              pid: initialRun.pid,
              startedAt: timestamp,
              message: 'Update triggered successfully',
            };
          }

          initialRun.status = 'failed';
          initialRun.exitCode = childExitCode ?? -1;
          initialRun.finishedAt = new Date().toISOString();
          await this.writeJsonAtomic(metadataFile, this.serializeRunMetadata(initialRun)).catch(
            () => {}
          );
          return {
            status: 'failed',
            success: false,
            runId,
            message: childError
              ? (childError as Error).message
              : `Managed update launcher exited with code ${childExitCode ?? -1}`,
          };
        }

        await new Promise((resolve) => setTimeout(resolve, ADMISSION_POLL_INTERVAL_MS));
      }

      return {
        status: 'uncertain',
        success: false,
        runId,
        message: 'Timed out waiting for managed update admission',
      };
    } catch (err) {
      if (logFd !== undefined) {
        try {
          closeSync(logFd);
        } catch {
          /* ignore */
        }
      }
      initialRun.status = 'failed';
      initialRun.finishedAt = new Date().toISOString();
      await this.writeJsonAtomic(metadataFile, this.serializeRunMetadata(initialRun)).catch(
        () => {}
      );
      return {
        status: 'failed',
        success: false,
        runId,
        message: err instanceof Error ? err.message : 'Unknown error launching managed update',
      };
    }
  }

  public async triggerUpdate(
    options: { trigger?: UpdateRunTrigger; runId?: string; requireManaged?: boolean } = {}
  ): Promise<LocalUpdateLaunchResult> {
    const readiness = await this.getLocalUpdateReadiness('servermon', {
      requireManaged: options.requireManaged,
    });
    if (!readiness.ready) {
      return {
        status: 'unsupported',
        success: false,
        message: readiness.reason || 'ServerMon app update is not available on this host',
      };
    }

    const appMeta = await this.readServermonInstallMetadata();
    const wrapperPath = this.getManagedWrapperPath();
    const useSystemd = await this.checkSystemdRun();

    if (useSystemd && wrapperPath) {
      return this.spawnManagedRun(wrapperPath, 'sudo', [appMeta.updateScript], {
        type: 'servermon',
        trigger: options.trigger ?? 'manual',
        runId: options.runId,
      });
    }

    const spawnCmd = useSystemd ? 'systemd-run' : 'sudo';
    const spawnArgs = useSystemd
      ? ['--scope', '--quiet', '--', 'sudo', appMeta.updateScript]
      : [appMeta.updateScript];

    const tracked = await this.spawnTrackedRun(spawnCmd, spawnArgs, undefined, {
      type: 'servermon',
      trigger: options.trigger ?? 'manual',
      runId: options.runId,
    });
    return tracked.success
      ? {
          status: 'accepted',
          success: true,
          runId: tracked.runId!,
          target: 'servermon',
          pid: tracked.pid,
          startedAt: tracked.startedAt!,
          message: tracked.message,
        }
      : {
          status: 'failed',
          success: false,
          message: tracked.message,
        };
  }

  private parseSystemctlShow(output: string): Record<string, string> {
    const parsed: Record<string, string> = {};
    for (const line of output.split('\n')) {
      const idx = line.indexOf('=');
      if (idx <= 0) continue;
      parsed[line.slice(0, idx)] = line.slice(idx + 1);
    }
    return parsed;
  }

  private parseWorkingDirectory(serviceFile: string): string | undefined {
    for (const rawLine of serviceFile.split('\n')) {
      const line = rawLine.trim();
      if (!line.startsWith('WorkingDirectory=')) continue;
      const value = line.slice('WorkingDirectory='.length).trim();
      return value || undefined;
    }
    return undefined;
  }

  private parseAgentInstallMetadata(raw: string): AgentInstallMetadata {
    const metadata: AgentInstallMetadata = {};
    for (const line of raw.split('\n')) {
      const idx = line.indexOf('=');
      if (idx <= 0) continue;
      const key = line.slice(0, idx).trim();
      const value = line.slice(idx + 1).trim();
      if (key === 'SERVERMON_AGENT_INSTALL_MODE') {
        metadata.installMode =
          value === 'release' || value === 'source' ? value : value ? 'unknown' : undefined;
      }
      if (key === 'SERVERMON_AGENT_VERSION_TARGET' && value) {
        metadata.versionTarget = value;
      }
      if (key === 'SERVERMON_AGENT_APP_DIR' && value) {
        metadata.appDir = value;
      }
    }
    return metadata;
  }

  public async getServermonAgentStatus(): Promise<ServermonAgentStatus> {
    try {
      const output = await execFileAsync('systemctl', [
        'show',
        AGENT_SERVICE_NAME,
        '--property=LoadState',
        '--property=ActiveState',
        '--property=UnitFileState',
        '--property=FragmentPath',
        '--no-pager',
      ]);
      const fields = this.parseSystemctlShow(String(output.stdout));
      const fragmentPath = fields.FragmentPath || undefined;
      let repoDir = process.env.SERVERMON_AGENT_REPO_DIR || DEFAULT_AGENT_REPO_DIR;
      let metadata: AgentInstallMetadata = {};

      if (fragmentPath && existsSync(fragmentPath)) {
        try {
          const serviceFile = await readFile(fragmentPath, 'utf-8');
          repoDir = this.parseWorkingDirectory(serviceFile) ?? repoDir;
        } catch (err) {
          log.warn(`Failed to read ${AGENT_SERVICE_NAME} unit file`, err);
        }
      }
      if (existsSync(AGENT_METADATA_FILE)) {
        try {
          metadata = this.parseAgentInstallMetadata(await readFile(AGENT_METADATA_FILE, 'utf-8'));
          repoDir = metadata.appDir ?? repoDir;
        } catch (err) {
          log.warn(`Failed to read ${AGENT_METADATA_FILE}`, err);
        }
      }

      const installed = fields.LoadState === 'loaded';
      const repoExists = existsSync(repoDir);
      return {
        serviceName: AGENT_SERVICE_NAME,
        installed,
        active: fields.ActiveState === 'active',
        enabled: fields.UnitFileState === 'enabled',
        installMode: metadata.installMode ?? (repoExists ? 'source' : undefined),
        versionTarget: metadata.versionTarget,
        loadState: fields.LoadState,
        activeState: fields.ActiveState,
        unitFileState: fields.UnitFileState,
        fragmentPath,
        repoDir: repoExists ? repoDir : undefined,
        updateSupported: installed && repoExists,
        message: installed
          ? repoExists
            ? undefined
            : `Agent repository not found at ${repoDir}`
          : 'servermon-agent service is not installed on this host',
      };
    } catch (err) {
      return {
        serviceName: AGENT_SERVICE_NAME,
        installed: false,
        active: false,
        enabled: false,
        updateSupported: false,
        message: err instanceof Error ? err.message : 'Unable to inspect servermon-agent',
      };
    }
  }

  public async triggerAgentUpdate(
    options: { trigger?: UpdateRunTrigger; runId?: string; requireManaged?: boolean } = {}
  ): Promise<LocalUpdateLaunchResult> {
    const readiness = await this.getLocalUpdateReadiness('agent', {
      requireManaged: options.requireManaged,
    });
    if (!readiness.ready) {
      return {
        status: 'unsupported',
        success: false,
        message: readiness.reason || 'ServerMon agent update is not available on this host',
      };
    }

    const status = await this.getServermonAgentStatus();
    if (!status.updateSupported || !status.repoDir) {
      return {
        status: 'unsupported',
        success: false,
        message: status.message || 'ServerMon agent update is not available on this host',
      };
    }

    const updateScript = buildAgentUpdateShell({
      mode: 'auto',
      appDir: status.repoDir,
      serviceName: AGENT_SERVICE_NAME,
    });

    const useSystemd = await this.checkSystemdRun();
    const wrapperPath = this.getManagedWrapperPath();

    if (useSystemd && wrapperPath) {
      return this.spawnManagedRun(wrapperPath, 'sudo', ['bash', '-lc', updateScript], {
        type: 'agent',
        trigger: options.trigger ?? 'manual',
        runId: options.runId,
      });
    }

    const spawnCmd = useSystemd ? 'systemd-run' : 'sudo';
    const spawnArgs = useSystemd
      ? ['--scope', '--quiet', '--', 'sudo', 'bash', '-lc', updateScript]
      : ['bash', '-lc', updateScript];

    const tracked = await this.spawnTrackedRun(spawnCmd, spawnArgs, undefined, {
      type: 'agent',
      trigger: options.trigger ?? 'manual',
      runId: options.runId,
    });
    return tracked.success
      ? {
          status: 'accepted',
          success: true,
          runId: tracked.runId!,
          target: 'agent',
          pid: tracked.pid,
          startedAt: tracked.startedAt!,
          message: tracked.message,
        }
      : {
          status: 'failed',
          success: false,
          message: tracked.message,
        };
  }

  public async recordSkippedUpdateRun(
    message: string,
    type: UpdateRunType = 'unknown',
    trigger: UpdateRunTrigger = 'manual'
  ): Promise<UpdateRunStatus> {
    const logDir = await this.ensureLogDir();
    const runIdBase = String(Date.now());
    const runId = `${this.LOG_PREFIX}${runIdBase}`;
    const timestamp = new Date().toISOString();
    const logFile = join(logDir, `${runId}.log`);
    const metadataFile = join(logDir, `${runId}.json`);
    const run: UpdateRunStatus = {
      runId: runIdBase,
      timestamp,
      type,
      trigger,
      status: 'skipped',
      pid: 0,
      exitCode: 0,
      startedAt: timestamp,
      finishedAt: timestamp,
      logContent: message,
    };

    await writeFile(logFile, `${timestamp} ${message}\n`);
    await writeFile(
      metadataFile,
      JSON.stringify(
        {
          runId: run.runId,
          timestamp: run.timestamp,
          type: run.type,
          trigger: run.trigger,
          status: run.status,
          pid: run.pid,
          exitCode: run.exitCode,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
        },
        null,
        2
      )
    );
    await this.pruneOldRuns(logDir);
    return run;
  }

  public async triggerLocalAutoUpdateRun(plan: {
    servermonNeedsUpdate: boolean;
    agentNeedsUpdate: boolean;
    agentRepoDir?: string;
  }): Promise<LocalUpdateLaunchResult> {
    if (!plan.servermonNeedsUpdate && !plan.agentNeedsUpdate) {
      const run = await this.recordSkippedUpdateRun(
        'No upstream changes detected',
        'combined',
        'scheduled'
      );
      return {
        status: 'accepted',
        success: true,
        message: 'No upstream changes detected',
        runId: run.runId,
        startedAt: run.startedAt,
      };
    }

    const script = this.buildLocalAutoUpdateScript(plan);
    const runType: UpdateRunType =
      plan.servermonNeedsUpdate && plan.agentNeedsUpdate
        ? 'combined'
        : plan.agentNeedsUpdate
          ? 'agent'
          : 'servermon';
    const useSystemd = await this.checkSystemdRun();
    const wrapperPath = this.getManagedWrapperPath();

    if (useSystemd && wrapperPath) {
      return this.spawnManagedRun(wrapperPath, 'sudo', ['bash', '-lc', script], {
        type: runType,
        trigger: 'scheduled',
      });
    }

    const spawnCmd = useSystemd ? 'systemd-run' : 'sudo';
    const spawnArgs = useSystemd
      ? ['--scope', '--quiet', '--', 'sudo', 'bash', '-lc', script]
      : ['bash', '-lc', script];

    const tracked = await this.spawnTrackedRun(spawnCmd, spawnArgs, undefined, {
      type: runType,
      trigger: 'scheduled',
    });
    return tracked.success
      ? {
          status: 'accepted',
          success: true,
          runId: tracked.runId!,
          target: runType,
          pid: tracked.pid,
          startedAt: tracked.startedAt!,
          message: tracked.message,
        }
      : {
          status: 'failed',
          success: false,
          message: tracked.message,
        };
  }

  private buildLocalAutoUpdateScript(plan: {
    servermonNeedsUpdate: boolean;
    agentNeedsUpdate: boolean;
    agentRepoDir?: string;
  }): string {
    const scriptBase = process.env.SERVERMON_REPO_DIR || '/opt/servermon/repo';
    const updateScript = `${scriptBase}/scripts/update-servermon.sh`;
    const lines = [
      'set -euo pipefail',
      'echo "=== ServerMon Local Auto Update ==="',
      `echo "Started at $(date -Is)"`,
    ];

    if (plan.servermonNeedsUpdate) {
      lines.push(
        'echo "ServerMon update phase"',
        `if ! ${JSON.stringify(updateScript)}; then`,
        '  echo "ServerMon update failed; stopping before agent update"',
        '  exit 1',
        'fi',
        'echo "ServerMon update succeeded"'
      );
    } else {
      lines.push('echo "ServerMon update phase skipped: no upstream changes"');
    }

    if (plan.agentNeedsUpdate && plan.agentRepoDir) {
      lines.push(
        'echo "Agent update phase"',
        buildAgentUpdateShell({
          mode: 'auto',
          appDir: plan.agentRepoDir,
          serviceName: AGENT_SERVICE_NAME,
        }),
        'echo "Agent update succeeded"'
      );
    } else {
      lines.push('echo "Agent update phase skipped"');
    }

    lines.push('echo "=== Local Auto Update Complete ==="');
    return lines.join('\n');
  }

  public async triggerSystemPackageUpdate(): Promise<{
    success: boolean;
    pid?: number;
    message: string;
    runId?: string;
  }> {
    const upgradeScript =
      'set -e; echo "=== System Package Update ===" ; ' +
      'echo "Refreshing package lists..." ; apt-get update -y ; ' +
      'echo "Installing upgrades..." ; apt-get upgrade -y ; ' +
      'echo "Cleaning up..." ; apt-get autoremove -y ; apt-get autoclean -y ; ' +
      'echo "=== Update Complete ==="';

    const useSystemd = await this.checkSystemdRun();
    const spawnCmd = useSystemd ? 'systemd-run' : 'sudo';
    const spawnArgs = useSystemd
      ? ['--scope', '--quiet', '--', 'sudo', 'bash', '-c', upgradeScript]
      : ['bash', '-c', upgradeScript];

    return this.spawnTrackedRun(
      spawnCmd,
      spawnArgs,
      { DEBIAN_FRONTEND: 'noninteractive' },
      { type: 'packages', trigger: 'manual' }
    );
  }
}

export const systemUpdateService = SystemUpdateService.getInstance();
