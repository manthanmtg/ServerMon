import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, join } from 'node:path';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { systemUpdateService } from '@/lib/updates/system-service';
import type { LocalAutoUpdateTarget } from '@/types/updates';

const execFileAsync = promisify(execFile);
const log = createLogger('auto-update');
const DEFAULT_CONFIG_PATH = '/etc/servermon/auto-update.json';
const DEFAULT_AGENT_CONFIG_PATH = '/etc/servermon/agent-auto-update.json';
const DEFAULT_ENV_PATH = '/etc/servermon/env';
const DEFAULT_TIME = '03:00';
const DEFAULT_GRACE_MINUTES = 120;
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_SOURCE_REMOTE = 'origin';
const DEFAULT_SOURCE_REF = 'main';

export function isValidAutoUpdateTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

const TimeZ = z
  .string()
  .regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm time')
  .transform(normalizeTime);

export const AutoUpdateSchedulePatchZ = z.object({
  enabled: z.boolean(),
  time: TimeZ,
  timezone: z.string().min(1).refine(isValidAutoUpdateTimezone, 'Invalid timezone'),
});

const AutoUpdateSettingsZ = z.object({
  enabled: z.boolean().default(false),
  time: TimeZ.default(DEFAULT_TIME),
  timezone: z.string().min(1).default(getSystemTimezone),
  missedRunGraceMinutes: z.number().int().min(1).default(DEFAULT_GRACE_MINUTES),
  missedRunMaxRetries: z.number().int().min(1).default(DEFAULT_MAX_RETRIES),
  lastScheduledDateLaunched: z.string().optional(),
  lastSkippedDate: z.string().optional(),
  lastCatchUpDateAttempted: z.string().optional(),
  activeRunId: z.string().optional(),
  lastRunStatus: z.enum(['running', 'completed', 'failed', 'skipped']).optional(),
  lastRunAt: z.string().optional(),
  lastRunMessage: z.string().optional(),
});

export type AutoUpdateSettings = z.infer<typeof AutoUpdateSettingsZ>;

export interface AutoUpdateScheduleState {
  enabled: boolean;
  nextRunAt: string | null;
  localDate: string;
  localTime: string;
  timezone: string;
}

export type AutoUpdateDecision =
  | {
      shouldLaunch: true;
      kind: 'scheduled' | 'catch-up';
      scheduledDate: string;
    }
  | {
      shouldLaunch: false;
      reason:
        | 'disabled'
        | 'active-run'
        | 'already-launched'
        | 'already-skipped'
        | 'not-due'
        | 'outside-grace'
        | 'catch-up-already-attempted';
      scheduledDate?: string;
    };

export type RepoUpdateCheck =
  | { status: 'changed'; localRef: string; upstreamRef: string; subject: string }
  | { status: 'unchanged'; localRef: string; upstreamRef: string; subject: string }
  | { status: 'failed'; message: string };

interface RepoUpdateCheckOptions {
  remote?: string;
  branch?: string;
  installedRef?: string;
}

interface ServerMonInstallMetadata {
  installMode: 'release' | 'source';
  repoDir?: string;
  sourceRef: string;
}

export type AutoUpdateRunResult =
  | { launched: true; runId?: string; scheduledDate: string; kind: 'scheduled' | 'catch-up' }
  | { launched: false; reason: string; scheduledDate?: string; runId?: string };

interface LocalParts {
  date: string;
  time: string;
  minutes: number;
}

function getAutoUpdateConfigPath(target: LocalAutoUpdateTarget = 'servermon'): string {
  if (target === 'agent') {
    return process.env.SERVERMON_AGENT_AUTO_UPDATE_CONFIG || DEFAULT_AGENT_CONFIG_PATH;
  }
  return process.env.SERVERMON_AUTO_UPDATE_CONFIG || DEFAULT_CONFIG_PATH;
}

function getSystemTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function getDefaultAutoUpdateSettings(): AutoUpdateSettings {
  return AutoUpdateSettingsZ.parse({});
}

function parseEnvFile(raw: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index <= 0) continue;
    values[trimmed.slice(0, index)] = trimmed.slice(index + 1).trim();
  }
  return values;
}

async function loadServerMonInstallMetadata(): Promise<ServerMonInstallMetadata> {
  let envFile: Record<string, string> = {};
  try {
    envFile = parseEnvFile(await readFile(DEFAULT_ENV_PATH, 'utf8'));
  } catch {
    envFile = {};
  }

  const installModeRaw = process.env.SERVERMON_INSTALL_MODE || envFile.SERVERMON_INSTALL_MODE;
  const installMode = installModeRaw === 'release' ? 'release' : 'source';
  const repoDir = process.env.SERVERMON_REPO_DIR || envFile.SERVERMON_REPO_DIR || undefined;
  const sourceRef =
    process.env.SERVERMON_SOURCE_REF || envFile.SERVERMON_SOURCE_REF || DEFAULT_SOURCE_REF;

  return { installMode, repoDir, sourceRef };
}

const targetSaveQueues = new Map<LocalAutoUpdateTarget, Promise<unknown>>();

function withTargetSaveLock<T>(target: LocalAutoUpdateTarget, fn: () => Promise<T>): Promise<T> {
  const prev = targetSaveQueues.get(target) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  targetSaveQueues.set(
    target,
    next.catch(() => undefined)
  );
  return next;
}

async function loadAutoUpdateSettingsStrict(
  target: LocalAutoUpdateTarget = 'servermon'
): Promise<AutoUpdateSettings> {
  try {
    const raw = await readFile(getAutoUpdateConfigPath(target), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return AutoUpdateSettingsZ.parse(parsed);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return getDefaultAutoUpdateSettings();
    }
    throw error;
  }
}

export async function loadAutoUpdateSettings(
  target: LocalAutoUpdateTarget = 'servermon'
): Promise<AutoUpdateSettings> {
  try {
    return await loadAutoUpdateSettingsStrict(target);
  } catch (error) {
    log.warn('Failed to load local auto-update settings; using defaults', error);
    return getDefaultAutoUpdateSettings();
  }
}

export async function saveAutoUpdateSettings(
  patch: Partial<AutoUpdateSettings>,
  target: LocalAutoUpdateTarget = 'servermon'
): Promise<AutoUpdateSettings> {
  return withTargetSaveLock(target, async () => {
    const current = await loadAutoUpdateSettingsStrict(target);
    const next = AutoUpdateSettingsZ.parse({ ...current, ...patch });
    const path = getAutoUpdateConfigPath(target);
    await mkdir(dirname(path), { recursive: true, mode: 0o755 });
    const tmpPath = `${path}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
    await writeFile(tmpPath, JSON.stringify(next, null, 2) + '\n', { mode: 0o644 });
    await rename(tmpPath, path);
    return next;
  });
}

export function getAutoUpdateScheduleState(
  settings: AutoUpdateSettings,
  now = new Date()
): AutoUpdateScheduleState {
  const local = getLocalParts(now, settings.timezone);
  return {
    enabled: settings.enabled,
    nextRunAt: settings.enabled ? getNextRunAt(settings, now).toISOString() : null,
    localDate: local.date,
    localTime: local.time,
    timezone: settings.timezone,
  };
}

export function shouldLaunchAutoUpdate(
  settings: AutoUpdateSettings,
  now = new Date(),
  activeRunStillRunning = false
): AutoUpdateDecision {
  const local = getLocalParts(now, settings.timezone);

  if (!settings.enabled) return { shouldLaunch: false, reason: 'disabled' };
  if (activeRunStillRunning || settings.lastRunStatus === 'running') {
    return { shouldLaunch: false, reason: 'active-run', scheduledDate: local.date };
  }

  if (settings.lastScheduledDateLaunched === local.date) {
    return { shouldLaunch: false, reason: 'already-launched', scheduledDate: local.date };
  }
  if (settings.lastSkippedDate === local.date) {
    return { shouldLaunch: false, reason: 'already-skipped', scheduledDate: local.date };
  }

  const scheduledMinutes = timeToMinutes(settings.time);
  const diffMinutes = local.minutes - scheduledMinutes;

  if (diffMinutes === 0) {
    return { shouldLaunch: true, kind: 'scheduled', scheduledDate: local.date };
  }
  if (diffMinutes < 0) {
    return { shouldLaunch: false, reason: 'not-due', scheduledDate: local.date };
  }
  if (diffMinutes > settings.missedRunGraceMinutes) {
    return { shouldLaunch: false, reason: 'outside-grace', scheduledDate: local.date };
  }
  if (settings.lastCatchUpDateAttempted === local.date) {
    return {
      shouldLaunch: false,
      reason: 'catch-up-already-attempted',
      scheduledDate: local.date,
    };
  }

  return { shouldLaunch: true, kind: 'catch-up', scheduledDate: local.date };
}

async function readInstalledCommit(): Promise<string | undefined> {
  try {
    const commit = (
      await readFile(join(process.cwd(), '.next', 'servermon-source-commit'), 'utf8')
    ).trim();
    if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) return commit;
    log.warn('Invalid installed source commit, falling back to checkout HEAD');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      log.warn('Cannot read installed source commit, falling back to checkout HEAD', error);
    }
  }
  return undefined;
}

function describeCommit(check: Exclude<RepoUpdateCheck, { status: 'failed' }>): string {
  return `${check.upstreamRef.slice(0, 12)} ${check.subject || '(no subject)'}`;
}

export async function checkRepoForUpdates(
  repoDir: string,
  options: RepoUpdateCheckOptions = {}
): Promise<RepoUpdateCheck> {
  try {
    const remote = options.remote ?? DEFAULT_SOURCE_REMOTE;
    const branch = options.branch?.trim();
    const fetchArgs = ['-C', repoDir, 'fetch', '--quiet'];
    if (branch) fetchArgs.push(remote, branch);
    await execFileAsync('git', fetchArgs, { timeout: 30000 });
    const localRef =
      options.installedRef ??
      (
        await execFileAsync('git', ['-C', repoDir, 'rev-parse', 'HEAD'], { timeout: 10000 })
      ).stdout.trim();
    const upstreamRevision = branch ? 'FETCH_HEAD' : '@{u}';
    const upstream = await execFileAsync(
      'git',
      ['-C', repoDir, 'log', '-1', '--format=%H %s', upstreamRevision],
      {
        timeout: 10000,
      }
    );
    const [upstreamRef, ...title] = upstream.stdout.trim().split(' ');
    if (!upstreamRef) throw new Error('Missing upstream commit');
    const subject = title.join(' ').replace(/\s+/g, ' ').slice(0, 300);
    return {
      status: localRef === upstreamRef ? 'unchanged' : 'changed',
      localRef,
      upstreamRef,
      subject,
    };
  } catch (error) {
    return {
      status: 'failed',
      message:
        error instanceof Error
          ? error.message
          : typeof error === 'string'
            ? error
            : 'Failed to check repository updates',
    };
  }
}

export async function runLocalAutoUpdateOnce(
  targetOrNow: LocalAutoUpdateTarget | Date = 'servermon',
  maybeNow = new Date()
): Promise<AutoUpdateRunResult> {
  const target = targetOrNow instanceof Date ? 'servermon' : targetOrNow;
  const now = targetOrNow instanceof Date ? targetOrNow : maybeNow;
  let settings = await loadAutoUpdateSettings(target);
  let activeRunStillRunning = false;

  if (settings.activeRunId) {
    const active = await systemUpdateService.getUpdateRunDetails(settings.activeRunId);
    activeRunStillRunning = active?.status === 'running';
    if (!activeRunStillRunning) {
      const nextStatus = active?.status === 'unknown' ? 'failed' : active?.status;
      settings = await saveAutoUpdateSettings(
        {
          activeRunId: undefined,
          lastRunStatus: nextStatus,
          ...(active?.status === 'unknown'
            ? {
                lastRunAt: active.finishedAt ?? now.toISOString(),
                lastRunMessage: 'Update outcome could not be verified',
              }
            : {}),
        },
        target
      );
    }
  }

  const decision = shouldLaunchAutoUpdate(settings, now, activeRunStillRunning);
  if (!decision.shouldLaunch) {
    return {
      launched: false,
      reason: decision.reason,
      scheduledDate: decision.scheduledDate,
    };
  }

  if (target === 'agent') {
    return runAgentAutoUpdate(decision, now, target);
  }

  return runServerMonAutoUpdate(decision, now, target);
}

async function runServerMonAutoUpdate(
  decision: Extract<AutoUpdateDecision, { shouldLaunch: true }>,
  now: Date,
  target: LocalAutoUpdateTarget
): Promise<AutoUpdateRunResult> {
  const metadata = await loadServerMonInstallMetadata();
  const servermonRepo = metadata.repoDir || '/opt/servermon/repo';
  const servermonCheck =
    metadata.installMode === 'release'
      ? null
      : await checkRepoForUpdates(servermonRepo, {
          remote: DEFAULT_SOURCE_REMOTE,
          branch: metadata.sourceRef,
          installedRef: await readInstalledCommit(),
        });
  if (servermonCheck?.status === 'failed') {
    await saveAutoUpdateSettings(
      {
        lastRunStatus: 'failed',
        lastRunAt: now.toISOString(),
        lastRunMessage: `ServerMon check failed: ${servermonCheck.message}`,
      },
      target
    );
    return {
      launched: false,
      reason: 'servermon-check-failed',
      scheduledDate: decision.scheduledDate,
    };
  }

  const latest = servermonCheck
    ? `. Latest upstream ${DEFAULT_SOURCE_REMOTE}/${metadata.sourceRef} ${describeCommit(servermonCheck)}`
    : '';
  if (servermonCheck?.status === 'unchanged') {
    const run = await systemUpdateService.recordSkippedUpdateRun(
      `ServerMon app auto-update skipped: no upstream changes detected${latest}`,
      'servermon',
      'scheduled'
    );
    await saveAutoUpdateSettings(
      {
        lastSkippedDate: decision.scheduledDate,
        lastRunStatus: 'skipped',
        lastRunAt: now.toISOString(),
        lastRunMessage: `No upstream changes detected${latest}`,
      },
      target
    );
    return {
      launched: false,
      reason: 'no-updates',
      scheduledDate: decision.scheduledDate,
      runId: run.runId,
    };
  }

  const launched = await systemUpdateService.triggerUpdate({ trigger: 'scheduled' });

  if (!launched.success) {
    if ('status' in launched && launched.status === 'busy') {
      return {
        launched: false,
        reason: 'busy',
        scheduledDate: decision.scheduledDate,
      };
    }
    await saveAutoUpdateSettings(
      {
        ...(decision.kind === 'catch-up'
          ? { lastCatchUpDateAttempted: decision.scheduledDate }
          : {}),
        lastRunStatus: 'failed',
        lastRunAt: now.toISOString(),
        lastRunMessage: launched.message,
      },
      target
    );
    return {
      launched: false,
      reason: 'launch-failed',
      scheduledDate: decision.scheduledDate,
    };
  }

  await saveAutoUpdateSettings(
    {
      ...(decision.kind === 'catch-up' ? { lastCatchUpDateAttempted: decision.scheduledDate } : {}),
      activeRunId: launched.runId,
      lastScheduledDateLaunched: decision.scheduledDate,
      lastRunStatus: 'running',
      lastRunAt: now.toISOString(),
      lastRunMessage: `ServerMon app auto-update launched${latest}`,
    },
    target
  );

  return {
    launched: true,
    runId: launched.runId,
    scheduledDate: decision.scheduledDate,
    kind: decision.kind,
  };
}

async function runAgentAutoUpdate(
  decision: Extract<AutoUpdateDecision, { shouldLaunch: true }>,
  now: Date,
  target: LocalAutoUpdateTarget
): Promise<AutoUpdateRunResult> {
  const agentStatus = await systemUpdateService.getServermonAgentStatus();
  if (!agentStatus.active || !agentStatus.updateSupported || !agentStatus.repoDir) {
    const run = await systemUpdateService.recordSkippedUpdateRun(
      agentStatus.message || 'Agent auto-update skipped: agent update is not available',
      'agent',
      'scheduled'
    );
    await saveAutoUpdateSettings(
      {
        lastSkippedDate: decision.scheduledDate,
        lastRunStatus: 'skipped',
        lastRunAt: now.toISOString(),
        lastRunMessage: agentStatus.message || 'Agent update is not available',
      },
      target
    );
    return {
      launched: false,
      reason: 'agent-unavailable',
      scheduledDate: decision.scheduledDate,
      runId: run.runId,
    };
  }

  if (agentStatus.installMode !== 'release') {
    const agentCheck = await checkRepoForUpdates(agentStatus.repoDir);
    if (agentCheck.status === 'failed') {
      await saveAutoUpdateSettings(
        {
          lastRunStatus: 'failed',
          lastRunAt: now.toISOString(),
          lastRunMessage: `Agent check failed: ${agentCheck.message}`,
        },
        target
      );
      return {
        launched: false,
        reason: 'agent-check-failed',
        scheduledDate: decision.scheduledDate,
      };
    }

    if (agentCheck.status !== 'changed') {
      const latest = `. Latest upstream ${describeCommit(agentCheck)}`;
      const run = await systemUpdateService.recordSkippedUpdateRun(
        `Agent auto-update skipped: no upstream changes detected${latest}`,
        'agent',
        'scheduled'
      );
      await saveAutoUpdateSettings(
        {
          lastSkippedDate: decision.scheduledDate,
          lastRunStatus: 'skipped',
          lastRunAt: now.toISOString(),
          lastRunMessage: `No upstream changes detected${latest}`,
        },
        target
      );
      return {
        launched: false,
        reason: 'no-updates',
        scheduledDate: decision.scheduledDate,
        runId: run.runId,
      };
    }
  }

  const launched = await systemUpdateService.triggerAgentUpdate({ trigger: 'scheduled' });
  if (!launched.success) {
    if ('status' in launched && launched.status === 'busy') {
      return {
        launched: false,
        reason: 'busy',
        scheduledDate: decision.scheduledDate,
      };
    }
    await saveAutoUpdateSettings(
      {
        ...(decision.kind === 'catch-up'
          ? { lastCatchUpDateAttempted: decision.scheduledDate }
          : {}),
        lastRunStatus: 'failed',
        lastRunAt: now.toISOString(),
        lastRunMessage: launched.message,
      },
      target
    );
    return {
      launched: false,
      reason: 'launch-failed',
      scheduledDate: decision.scheduledDate,
    };
  }

  await saveAutoUpdateSettings(
    {
      ...(decision.kind === 'catch-up' ? { lastCatchUpDateAttempted: decision.scheduledDate } : {}),
      activeRunId: launched.runId,
      lastScheduledDateLaunched: decision.scheduledDate,
      lastRunStatus: 'running',
      lastRunAt: now.toISOString(),
      lastRunMessage: 'Agent auto-update launched',
    },
    target
  );

  return {
    launched: true,
    runId: launched.runId,
    scheduledDate: decision.scheduledDate,
    kind: decision.kind,
  };
}

function normalizeTime(value: string): string {
  const [hourRaw, minuteRaw] = value.split(':');
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function timeToMinutes(value: string): number {
  const [hourRaw, minuteRaw] = normalizeTime(value).split(':');
  return Number(hourRaw) * 60 + Number(minuteRaw);
}

function getLocalParts(date: Date, timezone: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const map = new Map(parts.map((part) => [part.type, part.value]));
  const year = map.get('year') ?? '1970';
  const month = map.get('month') ?? '01';
  const day = map.get('day') ?? '01';
  const hour = map.get('hour') ?? '00';
  const minute = map.get('minute') ?? '00';
  return {
    date: `${year}-${month}-${day}`,
    time: `${hour}:${minute}`,
    minutes: Number(hour) * 60 + Number(minute),
  };
}

function getNextRunAt(settings: AutoUpdateSettings, now: Date): Date {
  const local = getLocalParts(now, settings.timezone);
  const scheduledMinutes = timeToMinutes(settings.time);
  const baseDate = local.minutes < scheduledMinutes ? local.date : addDays(local.date, 1);
  return zonedLocalDateTimeToUtc(baseDate, settings.time, settings.timezone);
}

function addDays(dateText: string, days: number): string {
  const [year, month, day] = dateText.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days, 12, 0, 0));
  return date.toISOString().slice(0, 10);
}

function zonedLocalDateTimeToUtc(dateText: string, timeText: string, timezone: string): Date {
  const [year, month, day] = dateText.split('-').map(Number);
  const [hour, minute] = normalizeTime(timeText).split(':').map(Number);
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  const local = getLocalParts(guess, timezone);
  const localDate = new Date(`${local.date}T${local.time}:00.000Z`);
  const desiredDate = new Date(`${dateText}T${normalizeTime(timeText)}:00.000Z`);
  const offset = localDate.getTime() - desiredDate.getTime();
  return new Date(guess.getTime() - offset);
}
