import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import {
  getAutoUpdateScheduleState,
  loadAutoUpdateSettings,
  saveAutoUpdateSettings,
} from '@/lib/updates/auto-update';
import { systemUpdateService } from '@/lib/updates/system-service';
import type { LocalAutoUpdateTarget, UpdateRunStatus } from '@/types/updates';
import { CliError } from './contract';

const log = createLogger('cli:servermon-updates');

const ALL_TARGETS: readonly LocalAutoUpdateTarget[] = ['servermon', 'agent'];

const historyCursorSchema = z.strictObject({
  startedAt: z.string().min(1),
  runId: z.string().min(1),
  target: z.enum(['servermon', 'agent']).nullable(),
});

export interface CliUpdateRunSummary {
  runId: string;
  target: LocalAutoUpdateTarget;
  trigger: 'manual' | 'scheduled';
  status: UpdateRunStatus['status'];
  startedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
}

export interface CliUpdateScheduleSummary {
  target: LocalAutoUpdateTarget;
  enabled: boolean;
  time: string;
  timezone: string;
  nextRunAt: string | null;
  lastRunStatus: UpdateRunStatus['status'] | null;
  lastRunAt: string | null;
}

export interface CliUpdateTargetStatus {
  target: LocalAutoUpdateTarget;
  ready: boolean;
  installed: boolean;
  state: 'ready' | 'not-installed' | 'unavailable';
  reason: string | null;
  installMode: 'release' | 'source' | 'unknown' | null;
  versionTarget: string | null;
  schedule: CliUpdateScheduleSummary;
  latestRun: CliUpdateRunSummary | null;
}

interface CliCredentialContext {
  tokenName?: string;
}

function getTokenName(credential: CliCredentialContext): string {
  return typeof credential.tokenName === 'string' && credential.tokenName.trim()
    ? credential.tokenName
    : 'environment';
}

function isLocalTargetRun(
  run: UpdateRunStatus
): run is UpdateRunStatus & { type: LocalAutoUpdateTarget } {
  return run.type === 'servermon' || run.type === 'agent';
}

function projectRunSummary(
  run: UpdateRunStatus & { type: LocalAutoUpdateTarget }
): CliUpdateRunSummary {
  return {
    runId: run.runId,
    target: run.type,
    trigger: run.trigger === 'scheduled' ? 'scheduled' : 'manual',
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? null,
    exitCode: run.exitCode ?? null,
  };
}

function projectSchedule(
  target: LocalAutoUpdateTarget,
  settings: Awaited<ReturnType<typeof loadAutoUpdateSettings>>
): CliUpdateScheduleSummary {
  const state = getAutoUpdateScheduleState(settings);
  return {
    target,
    enabled: settings.enabled,
    time: settings.time,
    timezone: settings.timezone,
    nextRunAt: state.nextRunAt,
    lastRunStatus: settings.lastRunStatus ?? null,
    lastRunAt: settings.lastRunAt ?? null,
  };
}

function encodeHistoryCursor(
  run: CliUpdateRunSummary,
  target: LocalAutoUpdateTarget | undefined
): string {
  return Buffer.from(
    JSON.stringify({
      startedAt: run.startedAt,
      runId: run.runId,
      target: target ?? null,
    })
  ).toString('base64url');
}

function decodeHistoryCursor(cursor: string, target: LocalAutoUpdateTarget | undefined) {
  try {
    const decoded = Buffer.from(cursor, 'base64url');
    if (decoded.toString('base64url') === cursor) {
      const parsed = historyCursorSchema.safeParse(JSON.parse(decoded.toString('utf8')));
      if (parsed.success && parsed.data.target === (target ?? null)) {
        return parsed.data;
      }
    }
  } catch {
    // Invalid cursor encodings share one public error.
  }
  throw new CliError('INVALID_INPUT', 'The cursor is invalid for this target filter.', ['cursor']);
}

export async function getCliUpdatesStatus(input: { target?: LocalAutoUpdateTarget }) {
  const targets = input.target ? [input.target] : ALL_TARGETS;
  const allRuns = await systemUpdateService.listUpdateRuns();
  const localRuns = allRuns.filter(isLocalTargetRun);

  const data: CliUpdateTargetStatus[] = await Promise.all(
    targets.map(async (target) => {
      const [readiness, settings] = await Promise.all([
        systemUpdateService.getLocalUpdateReadiness(target, { requireManaged: true }),
        loadAutoUpdateSettings(target),
      ]);
      const latest = localRuns.find((run) => run.type === target);
      return {
        target,
        ready: readiness.ready,
        installed: readiness.installed,
        state: readiness.state,
        reason: readiness.reason ?? null,
        installMode: readiness.installMode ?? null,
        versionTarget: readiness.versionTarget ?? null,
        schedule: projectSchedule(target, settings),
        latestRun: latest ? projectRunSummary(latest) : null,
      };
    })
  );

  return { data };
}

export async function startCliUpdate(
  credential: CliCredentialContext,
  input: { target: LocalAutoUpdateTarget; runId: string }
) {
  const tokenName = getTokenName(credential);
  log.info('CLI update start requested', {
    action: 'start',
    target: input.target,
    runId: input.runId,
    tokenName,
  });

  const result =
    input.target === 'agent'
      ? await systemUpdateService.triggerAgentUpdate({
          trigger: 'manual',
          runId: input.runId,
          requireManaged: true,
        })
      : await systemUpdateService.triggerUpdate({
          trigger: 'manual',
          runId: input.runId,
          requireManaged: true,
        });

  if (result.status === 'accepted') {
    return {
      data: {
        runId: result.runId,
        target: input.target,
        status: 'running' as const,
        startedAt: result.startedAt,
      },
    };
  }

  if (result.status === 'busy') {
    throw new CliError('CONFLICT', result.message);
  }
  if (result.status === 'unsupported') {
    throw new CliError('UPDATE_UNAVAILABLE', result.message);
  }
  if (result.status === 'uncertain') {
    throw new CliError('UPDATE_OUTCOME_UNKNOWN', `${result.message} (runId: ${result.runId})`, [
      result.runId,
    ]);
  }
  throw new CliError('INTERNAL_ERROR', result.message);
}

export async function listCliUpdateHistory(input: {
  target?: LocalAutoUpdateTarget;
  limit: number;
  cursor?: string;
}) {
  const cursor = input.cursor ? decodeHistoryCursor(input.cursor, input.target) : null;
  const allRuns = await systemUpdateService.listUpdateRuns();
  const filtered = allRuns
    .filter(isLocalTargetRun)
    .filter((run) => (!input.target ? true : run.type === input.target))
    .map(projectRunSummary);

  const afterCursor = cursor
    ? filtered.filter((run) => {
        const runTime = new Date(run.startedAt).getTime();
        const cursorTime = new Date(cursor.startedAt).getTime();
        if (runTime < cursorTime) return true;
        if (runTime > cursorTime) return false;
        return run.runId.localeCompare(cursor.runId) < 0;
      })
    : filtered;

  const page = afterCursor.slice(0, input.limit);
  const hasMore = afterCursor.length > input.limit;
  const nextCursor =
    hasMore && page.length > 0 ? encodeHistoryCursor(page[page.length - 1], input.target) : null;

  return { data: page, nextCursor };
}

export async function getCliUpdateRun(input: { runId: string }) {
  const run = await systemUpdateService.getUpdateRunDetails(input.runId);
  if (!run || !isLocalTargetRun(run) || run.admissionState === 'rejected') {
    throw new CliError('RECORD_NOT_FOUND', 'Update run not found.');
  }
  return { data: projectRunSummary(run) };
}

export async function getCliUpdateLogs(input: { runId: string }) {
  const logs = await systemUpdateService.getUpdateRunLogs(input.runId);
  if (!logs || !isLocalTargetRun(logs.run)) {
    throw new CliError('RECORD_NOT_FOUND', 'Update run not found.');
  }
  return {
    data: {
      runId: logs.run.runId,
      status: logs.run.status,
      output: logs.output,
      truncated: logs.truncated,
    },
  };
}

export async function getCliUpdateSchedule(input: { target?: LocalAutoUpdateTarget }) {
  const targets = input.target ? [input.target] : ALL_TARGETS;
  const data = await Promise.all(
    targets.map(async (target) => projectSchedule(target, await loadAutoUpdateSettings(target)))
  );
  return { data };
}

export async function setCliUpdateSchedule(
  credential: CliCredentialContext,
  input: { target: LocalAutoUpdateTarget; time: string; timezone: string }
) {
  const readiness = await systemUpdateService.getLocalUpdateReadiness(input.target, {
    requireManaged: true,
  });
  if (!readiness.ready) {
    throw new CliError(
      'UPDATE_UNAVAILABLE',
      readiness.reason || 'Update target is not available on this host.'
    );
  }

  let saved: Awaited<ReturnType<typeof saveAutoUpdateSettings>>;
  try {
    saved = await saveAutoUpdateSettings(
      { enabled: true, time: input.time, timezone: input.timezone },
      input.target
    );
  } catch {
    throw new CliError('INTERNAL_ERROR', 'Could not persist the auto-update schedule.');
  }

  log.info('CLI update schedule updated', {
    action: 'schedule-set',
    target: input.target,
    tokenName: getTokenName(credential),
  });

  return { data: projectSchedule(input.target, saved) };
}

export async function disableCliUpdateSchedule(
  credential: CliCredentialContext,
  input: { target: LocalAutoUpdateTarget }
) {
  let saved: Awaited<ReturnType<typeof saveAutoUpdateSettings>>;
  try {
    saved = await saveAutoUpdateSettings({ enabled: false }, input.target);
  } catch {
    throw new CliError('INTERNAL_ERROR', 'Could not persist the auto-update schedule.');
  }

  log.info('CLI update schedule disabled', {
    action: 'schedule-disable',
    target: input.target,
    tokenName: getTokenName(credential),
  });

  return { data: projectSchedule(input.target, saved) };
}
