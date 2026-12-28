import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CliError, getCliCommandSuggestions } from '../lib/cli/contract';
import { rankFuzzyMatches } from '../lib/cli/fuzzy';
import { isNamedTimeZone } from '../lib/script-runner/calendar';
import { checkOptions, type CliArgs } from './arguments';
import { cliRequest } from './client';
import { defaultContext, resolveCredentials, type Credentials } from './contexts';
import { escapeMultilineText, escapeText, renderResult } from './terminal';

type WireTarget = 'servermon' | 'agent';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMERIC_ID_RE = /^[0-9]{1,20}$/;
const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;
const WAIT_POLL_MS = 2000;
const INITIAL_ADMISSION_RETRY_MS = 5000;
const DEFAULT_WAIT_TIMEOUT_S = 900;

const runSummarySchema = z.object({
  runId: z.string(),
  target: z.enum(['servermon', 'agent']),
  trigger: z.enum(['manual', 'scheduled']),
  status: z.enum(['running', 'completed', 'failed', 'skipped', 'unknown']),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  exitCode: z.number().nullable(),
});

const scheduleSummarySchema = z.object({
  target: z.enum(['servermon', 'agent']),
  enabled: z.boolean(),
  time: z.string(),
  timezone: z.string(),
  nextRunAt: z.string().nullable(),
  lastRunStatus: z.enum(['running', 'completed', 'failed', 'skipped', 'unknown']).nullable(),
  lastRunAt: z.string().nullable(),
});

const targetStatusSchema = z.object({
  target: z.enum(['servermon', 'agent']),
  ready: z.boolean(),
  installed: z.boolean(),
  state: z.enum(['ready', 'not-installed', 'unavailable']),
  reason: z.string().nullable(),
  installMode: z.enum(['release', 'source', 'unknown']).nullable(),
  versionTarget: z.string().nullable(),
  schedule: scheduleSummarySchema,
  latestRun: runSummarySchema.nullable(),
});

const startResponseSchema = z.object({
  runId: z.string(),
  target: z.enum(['servermon', 'agent']),
  status: z.literal('running'),
  startedAt: z.string(),
});

const logsResponseSchema = z.object({
  runId: z.string(),
  status: z.enum(['running', 'completed', 'failed', 'skipped', 'unknown']),
  output: z.string(),
  truncated: z.boolean(),
});

type RunSummary = z.infer<typeof runSummarySchema>;

const UPDATE_TARGET_CANDIDATES = [
  { item: 'app' as const, terms: ['app', 'servermon', 'hub', 'web', 'server'] },
  { item: 'agent' as const, terms: ['agent', 'local-agent', 'fleet-agent'] },
];

function parseTarget(
  raw: string | undefined,
  required: true,
  commandForTarget?: (target: 'app' | 'agent') => string
): WireTarget;
function parseTarget(
  raw: string | undefined,
  required: false,
  commandForTarget?: (target: 'app' | 'agent') => string
): WireTarget | undefined;
function parseTarget(
  raw: string | undefined,
  required: boolean,
  commandForTarget?: (target: 'app' | 'agent') => string
): WireTarget | undefined {
  if (raw === undefined) {
    if (required) {
      throw new CliError(
        'INVALID_INPUT',
        'Target is required: specify "app" or "agent".',
        commandForTarget ? (['app', 'agent'] as const).map(commandForTarget) : undefined
      );
    }
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'app') return 'servermon';
  if (normalized === 'agent') return 'agent';
  const matches = rankFuzzyMatches(normalized, UPDATE_TARGET_CANDIDATES, {
    limit: 2,
    minScore: 0.48,
    tieBreak: (a, b) => a.localeCompare(b),
  }).map((match) => match.item);
  const targets = matches.length ? matches : (['app', 'agent'] as const);
  const suggestions = commandForTarget ? targets.map(commandForTarget) : [...targets];
  const hint = matches.length ? ` Did you mean "${matches[0]}"?` : '';
  throw new CliError(
    'INVALID_INPUT',
    `Unknown target "${raw}". Use "app" or "agent".${hint}`,
    suggestions
  );
}

function validateRunId(raw: string | undefined): string {
  if (!raw || (!UUID_RE.test(raw) && !NUMERIC_ID_RE.test(raw))) {
    throw new CliError('INVALID_INPUT', 'Run ID must be a valid UUID or numeric ID.');
  }
  return NUMERIC_ID_RE.test(raw) ? raw : raw.toLowerCase();
}

function parseLimit(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new CliError('INVALID_INPUT', 'Limit must be an integer between 1 and 50.');
  }
  const value = Number(raw);
  if (value < 1 || value > 50) {
    throw new CliError('INVALID_INPUT', 'Limit must be an integer between 1 and 50.');
  }
  return value;
}

function parseTimeoutSeconds(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_WAIT_TIMEOUT_S;
  if (!/^\d+$/.test(raw)) {
    throw new CliError('INVALID_INPUT', 'Timeout must be an integer between 1 and 3600 seconds.');
  }
  const value = Number(raw);
  if (value < 1 || value > 3600) {
    throw new CliError('INVALID_INPUT', 'Timeout must be an integer between 1 and 3600 seconds.');
  }
  return value;
}

function normalizeTimeInput(raw: string | undefined): string {
  if (!raw || !TIME_RE.test(raw)) {
    throw new CliError(
      'INVALID_INPUT',
      'Time must be in 24-hour HH:mm format (for example 03:00).'
    );
  }
  const [hour, minute] = raw.split(':');
  return `${String(Number(hour)).padStart(2, '0')}:${String(Number(minute)).padStart(2, '0')}`;
}

function validateTimezoneInput(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) {
    throw new CliError('INVALID_INPUT', 'Timezone is required (for example Asia/Kolkata).');
  }
  if (trimmed.length > 128 || !isNamedTimeZone(trimmed)) {
    throw new CliError(
      'INVALID_INPUT',
      `Invalid timezone "${raw}". Use a named IANA timezone such as UTC or Asia/Kolkata.`
    );
  }
  return trimmed;
}

function contextFlag(contextName: string | undefined): string {
  return contextName ? `--context ${contextName} ` : '';
}

function formatTargetLabel(target: WireTarget): string {
  return target === 'servermon' ? 'ServerMon app' : 'Local agent';
}

function formatTargetArg(target: WireTarget): string {
  return target === 'servermon' ? 'app' : 'agent';
}

function formatStatusLabel(state: 'ready' | 'not-installed' | 'unavailable'): string {
  switch (state) {
    case 'ready':
      return 'Ready';
    case 'not-installed':
      return 'Agent not installed';
    case 'unavailable':
      return 'Update unavailable';
  }
}

function formatTriggerLabel(trigger: RunSummary['trigger']): string {
  return trigger === 'scheduled' ? 'Scheduled' : 'Manual';
}

function formatStatusValueLabel(status: RunSummary['status']): string {
  if (status === 'unknown') {
    return 'Outcome unknown';
  }
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function formatRunStatusLabel(run: Pick<RunSummary, 'status' | 'exitCode'>): string {
  if (run.status === 'completed' && run.exitCode === null) {
    return 'Completed (unverified)';
  }
  return formatStatusValueLabel(run.status);
}

function handleLegacyHubError(error: unknown): never {
  if (error instanceof CliError && error.code === 'RESOURCE_UNKNOWN') {
    throw new CliError(
      'RESOURCE_UNKNOWN',
      error.message + ' Use an updated ServerMon hub or dashboard Settings.',
      error.fields,
      error.requestId
    );
  }
  throw error;
}

async function requestUpdates(
  credentials: Credentials,
  action: string,
  body: unknown,
  signal?: AbortSignal
) {
  try {
    return await cliRequest(credentials, `/resources/servermon.updates/${action}`, body, signal);
  } catch (error) {
    handleLegacyHubError(error);
  }
}

async function waitForRun(
  credentials: Credentials,
  runId: string,
  timeoutSeconds: number,
  machine: boolean
) {
  const controller = new AbortController();
  const onSigint = () => {
    const err = new Error('Interrupted');
    err.name = 'AbortError';
    controller.abort(err);
  };
  process.on('SIGINT', onSigint);

  const startedAtMs = Date.now();
  const deadlineMs = startedAtMs + timeoutSeconds * 1000;
  let observed = false;
  let lastProgressKey = '';

  const emitProgress = (key: string, line: string) => {
    if (machine || key === lastProgressKey) return;
    lastProgressKey = key;
    process.stderr.write(escapeText(line) + '\n');
  };

  try {
    while (true) {
      if (controller.signal.aborted) {
        throw controller.signal.reason;
      }

      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 0) {
        throw new CliError(
          'UPDATE_WAIT_TIMEOUT',
          `Timed out after ${timeoutSeconds}s waiting for update ${runId}.`
        );
      }

      const attemptController = new AbortController();
      const deadlineTimer = setTimeout(() => {
        const timeoutErr = new Error('Deadline');
        timeoutErr.name = 'WaitDeadlineError';
        attemptController.abort(timeoutErr);
      }, remainingMs);
      const combinedSignal = AbortSignal.any([controller.signal, attemptController.signal]);

      try {
        const response = await requestUpdates(credentials, 'show', { runId }, combinedSignal);
        clearTimeout(deadlineTimer);
        const run = runSummarySchema.parse(response.data);
        observed = true;

        if (run.status === 'running') {
          emitProgress(
            `state:running`,
            `Waiting for ${formatTargetLabel(run.target)} update (${run.runId})...`
          );
        } else if (run.status === 'completed') {
          if (run.exitCode === 0) {
            return { ...response, data: run };
          }
          throw new CliError(
            'UPDATE_OUTCOME_UNKNOWN',
            `Update ${run.runId} finished without a verified exit code.`
          );
        } else if (run.status === 'unknown') {
          throw new CliError(
            'UPDATE_OUTCOME_UNKNOWN',
            `Update ${run.runId} outcome could not be verified.`
          );
        } else if (run.status === 'failed' || run.status === 'skipped') {
          const exitSuffix = run.exitCode !== null ? ` (exit ${run.exitCode})` : '';
          throw new CliError('UPDATE_FAILED', `Update ${run.runId} ${run.status}${exitSuffix}.`);
        }
      } catch (error) {
        clearTimeout(deadlineTimer);
        if (controller.signal.aborted) {
          throw controller.signal.reason;
        }
        if (attemptController.signal.aborted) {
          throw new CliError(
            'UPDATE_WAIT_TIMEOUT',
            `Timed out after ${timeoutSeconds}s waiting for update ${runId}.`
          );
        }
        if (error instanceof CliError) {
          if (error.code === 'TRANSPORT_ERROR') {
            if (Date.now() >= deadlineMs) {
              throw new CliError(
                'UPDATE_WAIT_TIMEOUT',
                `Timed out after ${timeoutSeconds}s waiting for update ${runId}.`
              );
            }
            emitProgress(
              'retry:transport',
              `Hub unreachable; retrying status check for ${runId}...`
            );
          } else if (
            error.code === 'RECORD_NOT_FOUND' &&
            !observed &&
            Date.now() - startedAtMs < INITIAL_ADMISSION_RETRY_MS
          ) {
            emitProgress('retry:admission', `Waiting for update ${runId} to appear...`);
          } else {
            throw error;
          }
        } else {
          throw error;
        }
      }

      const sleepMs = Math.min(WAIT_POLL_MS, deadlineMs - Date.now());
      if (sleepMs <= 0) {
        throw new CliError(
          'UPDATE_WAIT_TIMEOUT',
          `Timed out after ${timeoutSeconds}s waiting for update ${runId}.`
        );
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          controller.signal.removeEventListener('abort', onAbort);
          resolve();
        }, sleepMs);
        const onAbort = () => {
          clearTimeout(timer);
          reject(controller.signal.reason);
        };
        controller.signal.addEventListener('abort', onAbort, { once: true });
      });
    }
  } finally {
    process.off('SIGINT', onSigint);
  }
}

export async function invokeServermonUpdates(args: CliArgs, machine: boolean) {
  const [, subcommand, third, fourth] = args.positionals;
  const action = subcommand ?? 'status';

  if (action === 'status') {
    checkOptions(args, []);
    const ctxPrefix = contextFlag(args.values.context);
    const target = parseTarget(
      third,
      false,
      (candidate) => `servermon ${ctxPrefix}updates status ${candidate}`
    );
    const credentials = await resolveCredentials(args.values.context);
    return requestUpdates(credentials, 'status', target ? { target } : {});
  }

  if (action === 'start') {
    checkOptions(args, ['yes']);
    const ctxPrefix = contextFlag(args.values.context);
    const target = parseTarget(
      third,
      true,
      (candidate) => `servermon ${ctxPrefix}updates start ${candidate} --yes`
    );
    const argTarget = formatTargetArg(target);
    if (!args.values.yes) {
      const confirmCmd = `servermon ${ctxPrefix}updates start ${argTarget} --yes`;
      throw new CliError('INVALID_INPUT', 'Confirm launching the update with --yes.', [confirmCmd]);
    }

    const runId = randomUUID().toLowerCase();
    const credentials = await resolveCredentials(args.values.context);
    const waitCmd = `servermon ${ctxPrefix}updates wait ${runId}`;
    const logsCmd = `servermon ${ctxPrefix}updates logs ${runId}`;
    const showCmd = `servermon ${ctxPrefix}updates show ${runId}`;

    try {
      const response = await requestUpdates(credentials, 'start', {
        target,
        runId,
        confirm: true,
      });
      const parsed = startResponseSchema.parse(response.data);
      const targetMeta =
        credentials.source === 'context'
          ? { context: args.values.context ?? defaultContext, server: credentials.server }
          : { context: null, server: credentials.server };

      return {
        ...response,
        data: {
          ...parsed,
          ...targetMeta,
          commands: {
            wait: waitCmd,
            logs: logsCmd,
          },
        },
      };
    } catch (error) {
      if (error instanceof CliError && error.code === 'TRANSPORT_ERROR') {
        throw new CliError(
          'TRANSPORT_ERROR',
          `Lost connection after submitting ${formatTargetLabel(target)} update ${runId}.`,
          [showCmd, waitCmd],
          error.requestId
        );
      }
      throw error;
    }
  }

  if (action === 'history') {
    checkOptions(args, ['limit', 'cursor']);
    const ctxPrefix = contextFlag(args.values.context);
    const target = parseTarget(
      third,
      false,
      (candidate) => `servermon ${ctxPrefix}updates history ${candidate}`
    );
    const limit = parseLimit(args.values.limit);
    const cursor = args.values.cursor;
    const credentials = await resolveCredentials(args.values.context);
    return requestUpdates(credentials, 'history', {
      ...(target ? { target } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
    });
  }

  if (action === 'show') {
    checkOptions(args, []);
    const runId = validateRunId(third);
    const credentials = await resolveCredentials(args.values.context);
    return requestUpdates(credentials, 'show', { runId });
  }

  if (action === 'wait') {
    checkOptions(args, ['timeout']);
    const runId = validateRunId(third);
    const timeoutSeconds = parseTimeoutSeconds(args.values.timeout);
    const credentials = await resolveCredentials(args.values.context);
    return waitForRun(credentials, runId, timeoutSeconds, machine);
  }

  if (action === 'logs') {
    checkOptions(args, []);
    const runId = validateRunId(third);
    const credentials = await resolveCredentials(args.values.context);
    return requestUpdates(credentials, 'logs', { runId });
  }

  if (action === 'schedule') {
    const ctxPrefix = contextFlag(args.values.context);
    if (third === 'show') {
      checkOptions(args, []);
      const target = parseTarget(
        fourth,
        false,
        (candidate) => `servermon ${ctxPrefix}updates schedule show ${candidate}`
      );
      const credentials = await resolveCredentials(args.values.context);
      return requestUpdates(credentials, 'schedule-show', target ? { target } : {});
    }

    if (third === 'set') {
      checkOptions(args, ['time', 'timezone', 'yes']);
      const target = parseTarget(
        fourth,
        true,
        (candidate) =>
          `servermon ${ctxPrefix}updates schedule set ${candidate} --time HH:mm --timezone ZONE --yes`
      );
      const time = normalizeTimeInput(args.values.time);
      const timezone = validateTimezoneInput(args.values.timezone);
      const argTarget = formatTargetArg(target);
      if (!args.values.yes) {
        const confirmCmd = `servermon ${ctxPrefix}updates schedule set ${argTarget} --time ${time} --timezone ${timezone} --yes`;
        throw new CliError('INVALID_INPUT', 'Confirm saving the schedule with --yes.', [
          confirmCmd,
        ]);
      }
      const credentials = await resolveCredentials(args.values.context);
      return requestUpdates(credentials, 'schedule-set', {
        target,
        time,
        timezone,
        confirm: true,
      });
    }

    if (third === 'disable') {
      checkOptions(args, ['yes']);
      const target = parseTarget(
        fourth,
        true,
        (candidate) => `servermon ${ctxPrefix}updates schedule disable ${candidate} --yes`
      );
      const argTarget = formatTargetArg(target);
      if (!args.values.yes) {
        const confirmCmd = `servermon ${ctxPrefix}updates schedule disable ${argTarget} --yes`;
        throw new CliError('INVALID_INPUT', 'Confirm disabling the schedule with --yes.', [
          confirmCmd,
        ]);
      }
      const credentials = await resolveCredentials(args.values.context);
      return requestUpdates(credentials, 'schedule-disable', {
        target,
        confirm: true,
      });
    }
  }

  const suggestions = getCliCommandSuggestions(['updates', subcommand ?? '', third ?? '']);
  throw new CliError(
    'INVALID_INPUT',
    suggestions.length
      ? 'Unknown updates command. Did you mean one of these?'
      : 'Unknown updates command. Run servermon updates --help.',
    suggestions
  );
}

function resolveUpdatesRenderTarget(args: CliArgs): {
  action: string;
  isScheduleList: boolean;
} {
  const [command, subcommand, third] = args.positionals;
  if (command === 'run' && subcommand === 'servermon.updates') {
    switch (third) {
      case 'schedule-show':
        return { action: 'schedule', isScheduleList: true };
      case 'schedule-set':
      case 'schedule-disable':
        return { action: 'schedule', isScheduleList: false };
      default:
        return { action: third ?? '', isScheduleList: false };
    }
  }
  return {
    action: subcommand ?? 'status',
    isScheduleList: subcommand === 'schedule' && third === 'show',
  };
}

export function renderUpdatesHuman(args: CliArgs, data: unknown, columns?: number): string {
  const { action, isScheduleList } = resolveUpdatesRenderTarget(args);

  if (action === 'status') {
    const items = z.array(targetStatusSchema).parse(data);
    return renderResult(
      items.map((item) => ({
        target: formatTargetLabel(item.target),
        state: formatStatusLabel(item.state),
        reason: item.reason ?? '—',
        schedule: item.schedule.enabled
          ? `${item.schedule.time} ${item.schedule.timezone}`
          : 'Disabled',
        nextRun: item.schedule.nextRunAt ?? '—',
        latestRun: item.latestRun
          ? `${formatRunStatusLabel(item.latestRun)} (${item.latestRun.runId})`
          : '—',
      })),
      columns
    );
  }

  if (action === 'start') {
    const parsed = startResponseSchema
      .extend({
        context: z.string().nullable().optional(),
        server: z.string().optional(),
        commands: z.object({ wait: z.string(), logs: z.string() }).optional(),
      })
      .parse(data);
    return renderResult(
      {
        target: formatTargetLabel(parsed.target),
        ...(parsed.server
          ? { server: parsed.context ? `${parsed.context} (${parsed.server})` : parsed.server }
          : {}),
        runId: parsed.runId,
        status: 'Running',
        startedAt: parsed.startedAt,
        ...(parsed.commands
          ? {
              waitCommand: parsed.commands.wait,
              logsCommand: parsed.commands.logs,
            }
          : {}),
      },
      columns
    );
  }

  if (action === 'history') {
    const rows = z.array(runSummarySchema).parse(data);
    return renderResult(
      rows.map((row) => {
        const baseStatus = formatRunStatusLabel(row);
        const status =
          (row.status === 'failed' || row.status === 'skipped') && row.exitCode !== null
            ? `${baseStatus} (exit ${row.exitCode})`
            : baseStatus;
        return {
          target: formatTargetLabel(row.target),
          source: formatTriggerLabel(row.trigger),
          status,
          startedAt: row.startedAt,
          runId: row.runId,
        };
      }),
      columns
    );
  }

  if (action === 'show' || action === 'wait') {
    const row = runSummarySchema.parse(data);
    return renderResult(
      {
        runId: row.runId,
        target: formatTargetLabel(row.target),
        trigger: formatTriggerLabel(row.trigger),
        status: formatRunStatusLabel(row),
        startedAt: row.startedAt,
        finishedAt: row.finishedAt ?? '—',
        exitCode: row.exitCode !== null ? row.exitCode : '—',
      },
      columns
    );
  }

  if (action === 'logs') {
    const logs = logsResponseSchema.parse(data);
    const body = escapeMultilineText(logs.output);
    if (!body) {
      return logs.truncated ? '... [truncated]\n' : '(no log output)\n';
    }
    const normalized = body.endsWith('\n') ? body : body + '\n';
    return logs.truncated ? normalized + '... [truncated]\n' : normalized;
  }

  if (action === 'schedule') {
    const items = isScheduleList
      ? z.array(scheduleSummarySchema).parse(data)
      : [scheduleSummarySchema.parse(data)];
    return renderResult(
      items.map((item) => {
        const lastStatus = item.lastRunStatus ? formatStatusValueLabel(item.lastRunStatus) : null;
        return {
          target: formatTargetLabel(item.target),
          enabled: item.enabled ? 'Enabled' : 'Disabled',
          time: item.time,
          timezone: item.timezone,
          nextRun: item.nextRunAt ?? '—',
          lastScheduled:
            lastStatus && item.lastRunAt
              ? `${lastStatus} (${item.lastRunAt})`
              : (lastStatus ?? '—'),
        };
      }),
      columns
    );
  }

  return renderResult(data, columns);
}
