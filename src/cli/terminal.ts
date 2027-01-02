import Table from 'cli-table3';
import { z } from 'zod';

const record = z.record(z.string(), z.unknown());

export function escapeText(text: string) {
  return Array.from(text, (char) => {
    const code = char.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159) ? ' ' : char;
  }).join('');
}

export function escapeMultilineText(text: string, { preserveTabs = false } = {}) {
  const normalized = text.replaceAll('\r\n', '\n').replaceAll('\r', ' ');
  return Array.from(normalized, (char) => {
    if (char === '\n' || (preserveTabs && char === '\t')) return char;
    const code = char.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159) ? ' ' : char;
  }).join('');
}

function renderValue(value: unknown) {
  if (value === null || value === undefined) return '—';
  return escapeText(typeof value === 'object' ? JSON.stringify(value) : String(value));
}

function table(head: string[], rows: string[][], colWidths: number[] = []) {
  const output = new Table({
    head,
    colWidths,
    wordWrap: true,
    wrapOnWordBoundary: false,
    style: { head: [], border: [], compact: true },
  });
  for (const row of rows) output.push(row);
  return output.toString();
}

function fields(row: Record<string, unknown>, width: number) {
  const rows = Object.entries(row).map(([key, value]) => [escapeText(key), renderValue(value)]);
  if (!rows.length) return '(no fields)';
  const labels = ['FIELD', 'VALUE'];
  const output = table(labels, rows);
  if (output.indexOf('\n') <= width) return output;
  const fieldWidth = Math.min(22, Math.floor(width / 3));
  return table(labels, rows, [fieldWidth, width - fieldWidth - 3]);
}

export function renderResult(data: unknown, columns = process.stdout.columns ?? 100) {
  const width = Math.max(columns, 24);
  if (!Array.isArray(data)) return fields(record.parse(data), width) + '\n';
  if (!data.length) return '(no results)\n';

  const rows = data.map((row) => record.parse(row));
  const keys = Object.keys(rows[0]);
  const colWidth = Math.floor((width - keys.length - 1) / keys.length);
  if (keys.length === 0 || colWidth < 12) {
    return rows.map((row) => fields(row, width)).join('\n\n') + '\n';
  }

  const labels = keys.map((key) => escapeText(key).toUpperCase());
  const values = rows.map((row) => keys.map((key) => renderValue(row[key])));
  const output = table(labels, values);
  return (
    (output.indexOf('\n') <= width
      ? output
      : table(
          labels,
          values,
          keys.map(() => colWidth)
        )) + '\n'
  );
}

const authStatusSchema = z.object({
  scope: z.string().optional(),
  permissions: z.array(z.string()).optional(),
  tokenName: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  context: z.string().nullable(),
  server: z.string(),
  source: z.enum(['context', 'environment']),
});

const scriptRunnerStatusSchema = z.object({
  supported: z.boolean(),
  online: z.boolean(),
  runtimes: z.array(z.string()),
});

const scriptSummarySchema = z
  .object({
    id: z.string(),
    title: z.string(),
    folder: z.string().nullable().optional(),
    language: z.string().default('bash'),
    updatedAt: z.string(),
  })
  .loose();

const scriptMutationSchema = z
  .object({
    id: z.string(),
    updated: z.boolean().optional(),
    deleted: z.boolean().optional(),
  })
  .loose();

const scriptRunSummarySchema = z
  .object({
    id: z.string(),
    scriptId: z.string().nullable().optional(),
    title: z.string(),
    language: z.string().default('bash'),
    status: z.string(),
    createdAt: z.string(),
    startedAt: z.string().nullable().optional(),
    finishedAt: z.string().nullable().optional(),
    exitCode: z.number().nullable().optional(),
    stopRequestedAt: z.string().nullable().optional(),
  })
  .loose();

const scriptRunStopSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    stopRequestedAt: z.string().nullable().optional(),
  })
  .loose();

const scriptRunOutputSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    truncated: z.boolean().optional(),
    entries: z.array(
      z.object({
        time: z.string(),
        stream: z.string(),
        text: z.string(),
      })
    ),
  })
  .loose();

const scriptRunLaunchSchema = z.object({
  run: z
    .object({
      id: z.string(),
      scriptId: z.string().nullable().optional(),
      title: z.string(),
      language: z.string().default('bash'),
      cwd: z.string(),
      attachmentCount: z.number().optional(),
      args: z.array(z.string()).default([]),
      timeoutSeconds: z.number(),
      status: z.string(),
      pythonEnvironment: z
        .object({
          name: z.string(),
          pythonVersion: z.string(),
        })
        .loose()
        .nullable()
        .optional(),
      requestedBy: z.string(),
      createdAt: z.string(),
    })
    .loose(),
});

export const scriptRunStatusLabels: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  stopped: 'Stopped',
  timed_out: 'Timed out',
  interrupted: 'Interrupted',
};

export const scriptLanguageLabels: Record<string, string> = {
  bash: 'Bash',
  python: 'Python',
  node: 'Node.js',
};

const scriptScheduleOutcomeLabels: Record<string, string> = {
  pending: 'Pending',
  queued: 'Queued',
  skipped: 'Skipped',
  failed: 'Failed',
};

const scriptScheduleCalendarSchema = z.object({
  frequency: z.enum(['daily', 'weekdays']),
  time: z.string(),
  timeZone: z.string(),
});

const scriptScheduleDetailSchema = z.object({
  enabled: z.boolean(),
  nextRunAt: z.string().nullable().optional(),
  intervalMinutes: z.number().nullable().optional(),
  calendar: scriptScheduleCalendarSchema.nullable().optional(),
  lastAttemptAt: z.string().nullable().optional(),
  lastOutcome: z.string().nullable().optional(),
  lastError: z.string().nullable().optional(),
});

const scriptScheduleReadSchema = z.object({
  id: z.string(),
  schedule: scriptScheduleDetailSchema.nullable(),
});

const scriptScheduleUpdateSchema = scriptScheduleDetailSchema.extend({
  scriptId: z.string(),
});

const scriptScheduleDeleteSchema = z.object({
  id: z.string(),
  deleted: z.boolean(),
});

function formatScriptScheduleTiming(schedule: z.infer<typeof scriptScheduleDetailSchema>): string {
  if (schedule.calendar) {
    const frequency = schedule.calendar.frequency === 'weekdays' ? 'Weekdays' : 'Daily';
    return `${frequency} at ${schedule.calendar.time} (${schedule.calendar.timeZone})`;
  }
  if (typeof schedule.intervalMinutes === 'number') {
    const minutes = schedule.intervalMinutes;
    if (minutes === 60) return 'Every 1 hour';
    if (minutes >= 60 && minutes % 60 === 0) return `Every ${minutes / 60} hours`;
    return `Every ${minutes} minutes`;
  }
  return '—';
}

function renderScriptScheduleFields(
  scriptId: string,
  schedule: z.infer<typeof scriptScheduleDetailSchema> | null,
  columns?: number
): string {
  if (!schedule) {
    return renderResult(
      {
        scriptId,
        status: 'Not scheduled',
        timing: '—',
        nextRunAt: '—',
      },
      columns
    );
  }
  return renderResult(
    {
      scriptId,
      status: schedule.enabled ? 'Enabled' : 'Disabled',
      timing: formatScriptScheduleTiming(schedule),
      nextRunAt: schedule.nextRunAt ?? '—',
      ...(schedule.lastAttemptAt ? { lastAttemptAt: schedule.lastAttemptAt } : {}),
      ...(schedule.lastOutcome
        ? { lastOutcome: scriptScheduleOutcomeLabels[schedule.lastOutcome] ?? schedule.lastOutcome }
        : {}),
      ...(schedule.lastError ? { lastError: schedule.lastError } : {}),
    },
    columns
  );
}

const endpointSummarySchema = z
  .object({
    slug: z.string(),
    name: z.string(),
    method: z.string(),
    type: z.string(),
    enabled: z.boolean(),
    executionCount: z.number(),
    lastExecutedAt: z.string().nullable().optional(),
    lastStatus: z.number().nullable().optional(),
  })
  .loose();

const endpointTypeLabels: Record<string, string> = {
  script: 'Script',
  logic: 'Logic',
  webhook: 'Webhook',
};

const endpointDeleteSchema = z.object({
  slug: z.string(),
  deleted: z.boolean(),
});

const endpointOutputSchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    method: z.string(),
    statusCode: z.number(),
    duration: z.number().nullable().optional(),
    triggeredBy: z.string().nullable().optional(),
    createdAt: z.string(),
    error: z.string().nullable().optional(),
    stdout: z.string().nullable().optional(),
    stderr: z.string().nullable().optional(),
    requestBody: z.string().nullable().optional(),
    responseBody: z.string().nullable().optional(),
  })
  .loose();

const endpointLogsSchema = z.object({
  slug: z.string(),
  total: z.number(),
  logs: z.array(
    z.object({
      id: z.string(),
      method: z.string(),
      statusCode: z.number(),
      duration: z.number().nullable().optional(),
      triggeredBy: z.string().nullable().optional(),
      createdAt: z.string(),
    })
  ),
});

const appSummarySchema = z
  .object({
    slug: z.string(),
    name: z.string(),
    status: z.string(),
    domain: z.string(),
    port: z.number(),
    tlsEnabled: z.boolean(),
    sourceType: z.string(),
    lastDeployedAt: z.string().nullable().optional(),
  })
  .loose();

const appDetailSchema = appSummarySchema
  .extend({
    currentReleaseId: z.string().nullable().optional(),
    releases: z.array(
      z
        .object({
          id: z.string(),
          status: z.string(),
          createdAt: z.string().nullable().optional(),
          activatedAt: z.string().nullable().optional(),
        })
        .loose()
    ),
  })
  .loose();

const appOperationRecordSchema = z
  .object({
    id: z.string(),
    appId: z.string(),
    type: z.string(),
    status: z.string(),
    phase: z.string(),
    trigger: z.string().optional(),
    createdAt: z.string(),
    scheduledFor: z.string().nullable().optional(),
    startedAt: z.string().nullable().optional(),
    deadlineAt: z.string().nullable().optional(),
    completedAt: z.string().nullable().optional(),
    workerId: z.string().nullable().optional(),
    errorCode: z.string().nullable().optional(),
    error: z.string().nullable().optional(),
  })
  .loose();

const wrappedOperationSchema = z.object({ operation: appOperationRecordSchema }).loose();

const appStatusLabels: Record<string, string> = {
  draft: 'Draft',
  deploying: 'Deploying',
  running: 'Running',
  failed: 'Failed',
  stopped: 'Stopped',
  unknown: 'Unknown',
};

const appSourceLabels: Record<string, string> = {
  local: 'Local',
  git: 'Git',
};

const appReleaseStatusLabels: Record<string, string> = {
  building: 'Building',
  active: 'Active',
  failed: 'Failed',
  superseded: 'Superseded',
  unknown: 'Unknown',
};

const appOperationTypeLabels: Record<string, string> = {
  deploy: 'Deploy',
  update: 'Update',
  rollback: 'Rollback',
  delete: 'Delete',
};

const appOperationStatusLabels: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  cancel_requested: 'Cancel requested',
  succeeded: 'Succeeded',
  failed: 'Failed',
  cancelled: 'Cancelled',
  unchanged: 'Unchanged',
};

const appOperationPhaseLabels: Record<string, string> = {
  queued: 'Queued',
  claiming: 'Claiming',
  preflight: 'Preflight',
  source: 'Source',
  install: 'Install',
  build: 'Build',
  stage: 'Stage',
  activate: 'Activate',
  health: 'Health check',
  routing: 'Routing',
  tls: 'TLS',
  finalize: 'Finalize',
  cleanup: 'Cleanup',
  terminal: 'Terminal',
};

const appTriggerLabels: Record<string, string> = {
  manual: 'Manual',
  auto: 'Automatic',
};

const systemRebootSchema = z
  .object({
    status: z.enum(['requested', 'simulated']),
  })
  .loose();

const systemRebootStatusLabels: Record<'requested' | 'simulated', string> = {
  requested: 'Reboot requested',
  simulated: 'Simulated (development/test mode)',
};

const systemRebootDetails: Record<'requested' | 'simulated', string> = {
  requested: 'Host reboot command issued. Check host availability before retrying.',
  simulated: 'No host reboot was executed because the server is not in production mode.',
};

const cronSourceLabels: Record<string, string> = {
  user: 'User',
  system: 'System',
  'etc-cron.d': 'cron.d',
  'etc-cron.daily': 'daily',
  'etc-cron.hourly': 'hourly',
  'etc-cron.weekly': 'weekly',
  'etc-cron.monthly': 'monthly',
};

const cronRunStatusLabels: Record<string, string> = {
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
};

const cronJobSchema = z
  .object({
    id: z.string(),
    expression: z.string(),
    command: z.string(),
    user: z.string(),
    source: z.string(),
    sourceFile: z.string().optional(),
    enabled: z.boolean(),
    comment: z.string().optional(),
    description: z.string().optional(),
    lastRun: z.string().optional(),
    nextRuns: z.array(z.string()).default([]),
  })
  .loose();

const cronsSnapshotSchema = z
  .object({
    source: z.enum(['crontab', 'mock']),
    crontabAvailable: z.boolean(),
    crontabError: z.string().optional(),
    summary: z
      .object({
        total: z.number(),
        active: z.number(),
        disabled: z.number(),
        userCrons: z.number(),
        systemCrons: z.number(),
        nextRunJob: z.string().optional(),
        nextRunTime: z.string().optional(),
      })
      .loose(),
    jobs: z.array(cronJobSchema),
    systemDirs: z
      .array(
        z
          .object({
            name: z.string(),
            count: z.number(),
          })
          .loose()
      )
      .default([]),
    recentLogs: z.array(z.unknown()).default([]),
    timestamp: z.string().optional(),
  })
  .loose();

const cronRunStatusSchema = z
  .object({
    runId: z.string(),
    jobId: z.string(),
    command: z.string(),
    pid: z.number(),
    status: z.string(),
    exitCode: z.number().nullable(),
    stdout: z.string().default(''),
    stderr: z.string().default(''),
    startedAt: z.string(),
    finishedAt: z.string().optional(),
  })
  .loose();

const cronMutationSchema = z
  .object({
    success: z.boolean(),
    message: z.string(),
    job: cronJobSchema.optional(),
  })
  .loose();

export function renderAuthStatusHuman(data: unknown, columns?: number): string {
  const parsed = authStatusSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const { scope, permissions, tokenName, expiresAt, context, server, source } = parsed.data;
  const permissionList = permissions?.length
    ? permissions.join(', ')
    : scope?.trim()
      ? scope.trim().split(/\s+/).join(', ')
      : '—';
  return renderResult(
    {
      context: source === 'environment' ? 'Environment' : (context ?? '—'),
      server,
      token: tokenName ?? (source === 'environment' ? 'Environment token' : '—'),
      permissions: permissionList,
      expiresAt: expiresAt ?? '—',
    },
    columns
  );
}

export function renderScriptRunnerStatusHuman(data: unknown, columns?: number): string {
  const parsed = scriptRunnerStatusSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const { supported, online, runtimes } = parsed.data;
  return renderResult(
    {
      worker: online ? 'Online' : supported ? 'Offline' : 'Unavailable',
      supported: supported ? 'Yes' : 'No',
      runtimes: runtimes.length ? runtimes.join(', ') : '—',
    },
    columns
  );
}

function formatRunTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? escapeText(value)
    : date.toISOString().slice(0, 19).replace('T', ' ') + 'Z';
}

function formatScriptUpdatedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? escapeText(value)
    : date.toISOString().slice(0, 16).replace('T', ' ') + 'Z';
}

export function renderScriptListHuman(
  data: unknown,
  columns = process.stdout.columns ?? 100
): string {
  const parsed = z.array(scriptSummarySchema).safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  if (!parsed.data.length) return '(no scripts)\n';
  const width = Math.max(columns, 24);
  const rows = parsed.data.map((script) => ({
    id: script.id,
    title: script.title,
    folder: script.folder?.trim() ? script.folder : '—',
    language: scriptLanguageLabels[script.language] ?? script.language,
    updatedAt: formatScriptUpdatedAt(script.updatedAt),
  }));
  if (width < 100) {
    return rows.map((row) => fields(row, width)).join('\n\n') + '\n';
  }
  const labels = ['ID', 'TITLE', 'FOLDER', 'LANG', 'UPDATED'];
  const values = rows.map((row) => [
    escapeText(row.id),
    escapeText(row.title),
    escapeText(row.folder),
    escapeText(row.language),
    escapeText(row.updatedAt),
  ]);
  const langWidth = 9;
  const updatedWidth = 19;
  const remaining = width - 6 - langWidth - updatedWidth;
  const idWidth = Math.min(38, Math.max(24, remaining - 26));
  const afterId = remaining - idWidth;
  const folderWidth = Math.min(18, Math.max(8, Math.floor(afterId * 0.3)));
  const titleWidth = afterId - folderWidth;
  return table(labels, values, [idWidth, titleWidth, folderWidth, langWidth, updatedWidth]) + '\n';
}

export function renderScriptDetailHuman(data: unknown, columns?: number): string {
  const parsed = scriptSummarySchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const script = parsed.data;
  return renderResult(
    {
      id: script.id,
      title: script.title,
      folder: script.folder?.trim() ? script.folder : '—',
      language: scriptLanguageLabels[script.language] ?? script.language,
      updatedAt: formatRunTimestamp(script.updatedAt),
    },
    columns
  );
}

export function renderScriptMutationHuman(data: unknown, columns?: number): string {
  const parsed = scriptMutationSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const { id, updated, deleted } = parsed.data;
  if (typeof deleted === 'boolean') {
    return renderResult({ id, status: deleted ? 'Deleted' : 'Unchanged' }, columns);
  }
  if (typeof updated === 'boolean') {
    return renderResult({ id, status: updated ? 'Updated' : 'Unchanged' }, columns);
  }
  return renderResult(data, columns);
}

export function renderScriptRunListHuman(
  data: unknown,
  columns = process.stdout.columns ?? 100
): string {
  const parsed = z.array(scriptRunSummarySchema).safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  if (!parsed.data.length) return '(no runs)\n';
  const width = Math.max(columns, 24);
  const rows = parsed.data.map((run) => ({
    id: run.id,
    title: run.title,
    language: scriptLanguageLabels[run.language] ?? run.language,
    status: scriptRunStatusLabels[run.status] ?? run.status,
    exitCode: run.exitCode !== null && run.exitCode !== undefined ? String(run.exitCode) : '—',
    createdAt: formatRunTimestamp(run.createdAt),
  }));
  if (width < 96) {
    return rows.map((row) => fields(row, width)).join('\n\n') + '\n';
  }
  const labels = ['ID', 'TITLE', 'LANG', 'STATUS', 'EXIT', 'CREATED'];
  const values = rows.map((row) => [
    escapeText(row.id),
    escapeText(row.title),
    escapeText(row.language),
    escapeText(row.status),
    escapeText(row.exitCode),
    escapeText(row.createdAt),
  ]);
  const langWidth = 9;
  const statusWidth = 13;
  const exitWidth = 6;
  const createdWidth = 22;
  const remaining = width - 7 - langWidth - statusWidth - exitWidth - createdWidth;
  const idWidth = Math.min(38, Math.floor(remaining * 0.52));
  const titleWidth = remaining - idWidth;
  return (
    table(labels, values, [idWidth, titleWidth, langWidth, statusWidth, exitWidth, createdWidth]) +
    '\n'
  );
}

export function renderScriptRunDetailHuman(data: unknown, columns?: number): string {
  const parsed = scriptRunSummarySchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const run = parsed.data;
  return renderResult(
    {
      id: run.id,
      scriptId: run.scriptId ?? '—',
      title: run.title,
      status: scriptRunStatusLabels[run.status] ?? run.status,
      language: scriptLanguageLabels[run.language] ?? run.language,
      exitCode: run.exitCode !== null && run.exitCode !== undefined ? String(run.exitCode) : '—',
      createdAt: formatRunTimestamp(run.createdAt),
      startedAt: run.startedAt ? formatRunTimestamp(run.startedAt) : '—',
      finishedAt: run.finishedAt ? formatRunTimestamp(run.finishedAt) : '—',
      ...(run.stopRequestedAt ? { stopRequestedAt: formatRunTimestamp(run.stopRequestedAt) } : {}),
    },
    columns
  );
}

export function renderScriptRunStopHuman(data: unknown, columns?: number): string {
  const parsed = scriptRunStopSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const run = parsed.data;
  const result = renderResult(
    {
      runId: run.id,
      status: scriptRunStatusLabels[run.status] ?? run.status,
      stopRequestedAt: run.stopRequestedAt ? formatRunTimestamp(run.stopRequestedAt) : '—',
    },
    columns
  );
  if (run.status !== 'running' || !run.stopRequestedAt) return result;
  const id = z.uuid().safeParse(run.id);
  return id.success
    ? `${result}Stop requested; poll to confirm:\nservermon get script-runner.runs ${id.data}\n`
    : `${result}Stop requested; check the run status to confirm.\n`;
}

export function renderScriptRunOutputHuman(data: unknown, columns?: number): string {
  const parsed = scriptRunOutputSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const { id, status, truncated, entries } = parsed.data;
  const statusLabel = scriptRunStatusLabels[status] ?? status;
  const header = `Run: ${escapeText(id)} (${escapeText(statusLabel)})${
    truncated ? ' — output truncated' : ''
  }`;
  if (!entries.length) return `${header}\n(no output)\n`;
  const lines = entries.map((entry) => {
    const time = escapeText(entry.time);
    const stream = escapeText(entry.stream);
    const text = escapeMultilineText(entry.text, { preserveTabs: true });
    const line = `${time} [${stream}] ${text}`;
    return line.endsWith('\n') ? line : `${line}\n`;
  });
  return `${header}\n${lines.join('')}`;
}

export function renderScriptRunLaunchHuman(data: unknown, columns?: number): string {
  const parsed = scriptRunLaunchSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const { run } = parsed.data;
  return renderResult(
    {
      runId: run.id,
      scriptId: run.scriptId ?? '—',
      title: run.title,
      status: scriptRunStatusLabels[run.status] ?? run.status,
      language: scriptLanguageLabels[run.language] ?? run.language,
      cwd: run.cwd,
      args: run.args.length ? run.args.join(' ') : '—',
      timeout: `${run.timeoutSeconds}s`,
      ...(run.pythonEnvironment
        ? {
            pythonEnv: `${run.pythonEnvironment.name} (${run.pythonEnvironment.pythonVersion})`,
          }
        : {}),
      ...(run.attachmentCount ? { attachments: String(run.attachmentCount) } : {}),
      requestedBy: run.requestedBy,
      createdAt: formatRunTimestamp(run.createdAt),
    },
    columns
  );
}

export function renderScriptScheduleHuman(data: unknown, columns?: number): string {
  const readParsed = scriptScheduleReadSchema.safeParse(data);
  if (readParsed.success) {
    return renderScriptScheduleFields(readParsed.data.id, readParsed.data.schedule, columns);
  }
  const updateParsed = scriptScheduleUpdateSchema.safeParse(data);
  if (updateParsed.success) {
    const { scriptId, ...schedule } = updateParsed.data;
    return renderScriptScheduleFields(scriptId, schedule, columns);
  }
  return renderResult(data, columns);
}

export function renderScriptScheduleDeleteHuman(data: unknown, columns?: number): string {
  const parsed = scriptScheduleDeleteSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  return renderResult(
    {
      scriptId: parsed.data.id,
      status: parsed.data.deleted ? 'Schedule removed' : 'Unchanged',
    },
    columns
  );
}

export function renderEndpointSummaryHuman(
  data: unknown,
  columns = process.stdout.columns ?? 100
): string {
  const width = Math.max(columns, 24);
  if (Array.isArray(data)) {
    const parsedList = z.array(endpointSummarySchema).safeParse(data);
    if (!parsedList.success) return renderResult(data, width);
    if (!parsedList.data.length) return '(no results)\n';
    const rows = parsedList.data.map((ep) => ({
      slug: ep.slug,
      name: ep.name,
      method: ep.method,
      type: endpointTypeLabels[ep.type] ?? ep.type,
      state: ep.enabled ? 'Enabled' : 'Disabled',
      runs: ep.executionCount,
      lastStatus: ep.lastStatus ?? '—',
      lastRun: ep.lastExecutedAt ? formatRunTimestamp(ep.lastExecutedAt) : '—',
    }));
    if (width < 120) return rows.map((row) => fields(row, width)).join('\n\n') + '\n';
    return renderResult(rows, width);
  }
  const parsed = endpointSummarySchema.safeParse(data);
  if (!parsed.success) return renderResult(data, width);
  const ep = parsed.data;
  return renderResult(
    {
      slug: ep.slug,
      name: ep.name,
      method: ep.method,
      type: endpointTypeLabels[ep.type] ?? ep.type,
      state: ep.enabled ? 'Enabled' : 'Disabled',
      executions: ep.executionCount,
      lastStatus: ep.lastStatus ?? '—',
      lastExecutedAt: ep.lastExecutedAt ? formatRunTimestamp(ep.lastExecutedAt) : '—',
    },
    width
  );
}

export function renderEndpointDeleteHuman(data: unknown, columns?: number): string {
  const parsed = endpointDeleteSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  return renderResult(
    {
      slug: parsed.data.slug,
      status: parsed.data.deleted ? 'Deleted' : 'Unchanged',
    },
    columns
  );
}

export function renderEndpointOutputHuman(
  data: unknown,
  columns = process.stdout.columns ?? 100
): string {
  const width = Math.max(columns, 24);
  const parsed = endpointOutputSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, width);
  const entry = parsed.data;
  const header = renderResult(
    {
      id: entry.id,
      slug: entry.slug,
      method: entry.method,
      status: entry.statusCode,
      duration:
        entry.duration !== null && entry.duration !== undefined ? `${entry.duration}ms` : '—',
      trigger: entry.triggeredBy?.trim() || '—',
      createdAt: formatRunTimestamp(entry.createdAt),
    },
    width
  );
  const sections: Array<[string, string | null | undefined]> = [
    ['Error', entry.error],
    ['Stdout', entry.stdout],
    ['Stderr', entry.stderr],
    ['Request body', entry.requestBody],
    ['Response body', entry.responseBody],
  ];
  const renderedSections = sections
    .filter(([, value]) => typeof value === 'string' && value.length > 0)
    .map(([label, value]) => {
      const text = escapeMultilineText(value as string, { preserveTabs: true });
      return `\n${label}:\n${text.endsWith('\n') ? text : `${text}\n`}`;
    });
  if (!renderedSections.length) return `${header}(no output)\n`;
  return `${header}${renderedSections.join('')}`;
}

export function renderEndpointLogsHuman(
  data: unknown,
  columns = process.stdout.columns ?? 100
): string {
  const width = Math.max(columns, 24);
  const parsed = endpointLogsSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, width);
  const { slug, total, logs } = parsed.data;
  const summary = `Endpoint: ${escapeText(slug)} (${total} total)`;
  if (!logs.length) return `${summary}\n(no executions)\n`;
  const rows = logs.map((log) => ({
    id: log.id,
    method: log.method,
    status: log.statusCode,
    duration: log.duration !== null && log.duration !== undefined ? `${log.duration}ms` : '—',
    trigger: log.triggeredBy?.trim() || '—',
    createdAt: formatRunTimestamp(log.createdAt),
  }));
  const body =
    width < 96
      ? rows.map((row) => fields(row, width)).join('\n\n') + '\n'
      : renderResult(rows, width);
  return `${summary}\n${body}`;
}

export function renderAppListHuman(data: unknown, columns = process.stdout.columns ?? 100): string {
  const width = Math.max(columns, 24);
  const parsed = z.array(appSummarySchema).safeParse(data);
  if (!parsed.success) return renderResult(data, width);
  if (!parsed.data.length) return '(no apps)\n';
  const rows = parsed.data.map((app) => ({
    slug: app.slug,
    name: app.name,
    status: appStatusLabels[app.status] ?? app.status,
    domain: app.domain,
    port: app.port,
    tls: app.tlsEnabled ? 'Enabled' : 'Disabled',
    source: appSourceLabels[app.sourceType] ?? app.sourceType,
    lastDeployedAt: app.lastDeployedAt ? formatRunTimestamp(app.lastDeployedAt) : '—',
  }));
  if (width < 120) return rows.map((row) => fields(row, width)).join('\n\n') + '\n';
  return renderResult(rows, width);
}

export function renderAppDetailHuman(
  data: unknown,
  columns = process.stdout.columns ?? 100
): string {
  const width = Math.max(columns, 24);
  const parsed = appDetailSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, width);
  const app = parsed.data;
  const summary = renderResult(
    {
      slug: app.slug,
      name: app.name,
      status: appStatusLabels[app.status] ?? app.status,
      domain: app.domain,
      port: app.port,
      tls: app.tlsEnabled ? 'Enabled' : 'Disabled',
      source: appSourceLabels[app.sourceType] ?? app.sourceType,
      currentRelease: app.currentReleaseId ?? '—',
      lastDeployedAt: app.lastDeployedAt ? formatRunTimestamp(app.lastDeployedAt) : '—',
    },
    width
  );
  if (!app.releases.length) return `${summary}Releases:\n(no releases)\n`;
  const rows = app.releases.map((release) => ({
    id: release.id,
    status: appReleaseStatusLabels[release.status] ?? release.status,
    createdAt: release.createdAt ? formatRunTimestamp(release.createdAt) : '—',
    activatedAt: release.activatedAt ? formatRunTimestamp(release.activatedAt) : '—',
  }));
  const renderedReleases =
    width < 96
      ? rows.map((row) => fields(row, width)).join('\n\n') + '\n'
      : renderResult(rows, width);
  return `${summary}Releases (${app.releases.length}):\n${renderedReleases}`;
}

export function renderAppOperationHuman(data: unknown, columns?: number): string {
  const wrapped = wrappedOperationSchema.safeParse(data);
  const direct = wrapped.success ? null : appOperationRecordSchema.safeParse(data);
  const op = wrapped.success ? wrapped.data.operation : direct?.success ? direct.data : null;
  if (!op) return renderResult(data, columns);
  return renderResult(
    {
      operationId: op.id,
      type: appOperationTypeLabels[op.type] ?? op.type,
      status: appOperationStatusLabels[op.status] ?? op.status,
      phase: appOperationPhaseLabels[op.phase] ?? op.phase,
      trigger: op.trigger ? (appTriggerLabels[op.trigger] ?? op.trigger) : '—',
      appId: op.appId,
      createdAt: formatRunTimestamp(op.createdAt),
      ...(op.scheduledFor ? { scheduledFor: formatRunTimestamp(op.scheduledFor) } : {}),
      ...(op.startedAt ? { startedAt: formatRunTimestamp(op.startedAt) } : {}),
      ...(op.deadlineAt ? { deadlineAt: formatRunTimestamp(op.deadlineAt) } : {}),
      ...(op.completedAt ? { completedAt: formatRunTimestamp(op.completedAt) } : {}),
      ...(op.workerId ? { workerId: op.workerId } : {}),
      ...(op.errorCode ? { errorCode: op.errorCode } : {}),
      ...(op.error ? { error: op.error } : {}),
    },
    columns
  );
}

export function renderSystemRebootHuman(data: unknown, columns?: number): string {
  const parsed = systemRebootSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const { status } = parsed.data;
  return renderResult(
    {
      status: systemRebootStatusLabels[status],
      detail: systemRebootDetails[status],
    },
    columns
  );
}

function cronJobFields(job: z.infer<typeof cronJobSchema>) {
  return {
    id: job.id,
    schedule: job.expression,
    user: job.user,
    source: cronSourceLabels[job.source] ?? job.source,
    ...(job.sourceFile ? { sourceFile: job.sourceFile } : {}),
    status: job.enabled ? 'Enabled' : 'Disabled',
    command: job.command,
    ...(job.comment ? { comment: job.comment } : {}),
    ...(job.description ? { description: job.description } : {}),
    ...(job.lastRun ? { lastRun: formatRunTimestamp(job.lastRun) } : {}),
    nextRuns: job.nextRuns.length ? job.nextRuns.map(formatRunTimestamp).join(', ') : '—',
  };
}

export function renderCronsSnapshotHuman(data: unknown, columns?: number): string {
  const parsed = cronsSnapshotSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const { source, crontabAvailable, crontabError, summary, jobs, systemDirs, recentLogs } =
    parsed.data;
  const header = renderResult(
    {
      source: source === 'crontab' ? 'Crontab' : 'Mock (demo)',
      crontab: crontabAvailable ? 'Available' : 'Unavailable',
      ...(crontabError ? { crontabError } : {}),
      total: summary.total,
      active: summary.active,
      disabled: summary.disabled,
      user: summary.userCrons,
      system: summary.systemCrons,
      nextRun: summary.nextRunJob ?? '—',
      nextRunTime: summary.nextRunTime ? formatRunTimestamp(summary.nextRunTime) : '—',
      recentLogs: recentLogs.length,
    },
    columns
  );
  const jobsSection = jobs.length
    ? `Jobs (${jobs.length}):\n${renderResult(
        jobs.map((job) => ({
          id: job.id,
          schedule: job.expression,
          user: job.user,
          source: cronSourceLabels[job.source] ?? job.source,
          status: job.enabled ? 'Enabled' : 'Disabled',
          nextRun: job.nextRuns[0] ? formatRunTimestamp(job.nextRuns[0]) : '—',
          command: job.command,
        })),
        columns
      )}`
    : 'Jobs:\n(no jobs)\n';
  const dirsLine = systemDirs.length
    ? `System directories: ${systemDirs
        .map((dir) => `${escapeText(dir.name)} (${dir.count})`)
        .join(', ')}\n`
    : '';
  return `${header}${jobsSection}${dirsLine}`;
}

export function renderCronJobHuman(data: unknown, columns?: number): string {
  const parsed = cronJobSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  return renderResult(cronJobFields(parsed.data), columns);
}

export function renderCronRunsHuman(data: unknown, jobId?: string, columns?: number): string {
  const parsed = z.array(cronRunStatusSchema).safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const runs = parsed.data;
  const header = jobId
    ? `Job: ${escapeText(jobId)} (${runs.length} ${runs.length === 1 ? 'run' : 'runs'})\n`
    : '';
  if (!runs.length) return `${header}(no manual runs)\n`;
  const rows = runs.map((run) => ({
    runId: run.runId,
    status: cronRunStatusLabels[run.status] ?? run.status,
    exitCode: run.exitCode !== null ? String(run.exitCode) : '—',
    pid: run.pid,
    startedAt: formatRunTimestamp(run.startedAt),
    finishedAt: run.finishedAt ? formatRunTimestamp(run.finishedAt) : '—',
  }));
  const outputs = runs
    .map((run) => {
      const stdout = run.stdout
        ? `Run ${escapeText(run.runId)} output:\n${escapeMultilineText(run.stdout, { preserveTabs: true })}${run.stdout.endsWith('\n') ? '' : '\n'}`
        : '';
      const stderr = run.stderr
        ? `Run ${escapeText(run.runId)} errors:\n${escapeMultilineText(run.stderr, { preserveTabs: true })}${run.stderr.endsWith('\n') ? '' : '\n'}`
        : '';
      return `${stdout}${stderr}`;
    })
    .filter(Boolean)
    .join('');
  return `${header}${renderResult(rows, columns)}${outputs}`;
}

export function renderCronRunStatusHuman(data: unknown, columns?: number): string {
  const parsed = cronRunStatusSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const run = parsed.data;
  const tableOutput = renderResult(
    {
      runId: run.runId,
      jobId: run.jobId,
      status: cronRunStatusLabels[run.status] ?? run.status,
      pid: run.pid,
      exitCode: run.exitCode !== null ? String(run.exitCode) : '—',
      command: run.command,
      startedAt: formatRunTimestamp(run.startedAt),
      ...(run.finishedAt ? { finishedAt: formatRunTimestamp(run.finishedAt) } : {}),
    },
    columns
  );
  const stdout = run.stdout
    ? `Output:\n${escapeMultilineText(run.stdout, { preserveTabs: true })}${run.stdout.endsWith('\n') ? '' : '\n'}`
    : '';
  const stderr = run.stderr
    ? `Errors:\n${escapeMultilineText(run.stderr, { preserveTabs: true })}${run.stderr.endsWith('\n') ? '' : '\n'}`
    : '';
  return `${tableOutput}${stdout}${stderr}`;
}

export function renderCronMutationHuman(data: unknown, columns?: number): string {
  const parsed = cronMutationSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const { success, message, job } = parsed.data;
  const summary = renderResult(
    {
      status: success ? 'Succeeded' : 'Failed',
      message,
    },
    columns
  );
  return job ? `${summary}Job:\n${renderResult(cronJobFields(job), columns)}` : summary;
}

const databaseEngineLabels: Record<string, string> = {
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mongo: 'MongoDB',
};

const databaseStatusLabels: Record<string, string> = {
  draft: 'Draft',
  deploying: 'Deploying',
  running: 'Running',
  stopped: 'Stopped',
  failed: 'Failed',
  unknown: 'Unknown',
};

const databaseEndpointStatusLabels: Record<string, string> = {
  listening: 'Listening',
  offline: 'Offline',
  blocked: 'Blocked',
  draining: 'Draining',
};

const databaseTlsModeLabels: Record<string, string> = {
  letsencrypt: "Let's Encrypt",
  private: 'Private CA',
};

const databaseFirewallLabels: Record<string, string> = {
  managed: 'Managed',
  missing: 'Missing',
  unavailable: 'Unavailable',
};

const databaseSrvStateLabels: Record<string, string> = {
  pending: 'Pending',
  verified: 'Verified',
  conflict: 'Conflict',
  unavailable: 'Unavailable',
};

const databaseSrvStatusSchema = z
  .object({
    mode: z.string(),
    state: z.string(),
    checkedAt: z.string().optional(),
  })
  .loose();

const databaseEndpointSchema = z
  .object({
    id: z.string().optional(),
    nodeId: z.string().optional(),
    host: z.string(),
    port: z.number(),
    status: z.string().optional(),
    tlsMode: z.string().optional(),
    tlsExpiresAt: z.string().optional(),
    renewalFailed: z.boolean().optional(),
    allowAll: z.boolean().optional(),
    cidrs: z.array(z.string()).optional(),
    firewall: z.string().optional(),
    srv: databaseSrvStatusSchema.optional(),
    connections: z.number().optional(),
  })
  .loose();

const databaseBackupSchema = z
  .object({
    id: z.string(),
    templateId: z.string().optional(),
    version: z.string().optional(),
    bytes: z.number().optional(),
    createdAt: z.string().optional(),
    completedAt: z.string().optional(),
    restoredAt: z.string().optional(),
  })
  .loose();

const databaseSummarySchema = z
  .object({
    id: z.string().optional(),
    name: z.string(),
    slug: z.string().optional(),
    nodeId: z.string().optional(),
    templateId: z.string(),
    version: z.string(),
    status: z.string(),
    port: z.number(),
    sslMode: z.string().optional(),
    dataPath: z.string().optional(),
    username: z.string().optional(),
    databaseName: z.string().optional(),
    backupHours: z.number().optional(),
    lastBackupAt: z.string().nullish(),
    retiredAt: z.string().nullish(),
    reader: z.boolean().optional(),
    certificateHost: z.string().optional(),
    endpoint: databaseEndpointSchema.nullish(),
    operation: z
      .object({
        action: z.string(),
        state: z.string(),
        stage: z.string().optional(),
      })
      .loose()
      .nullish(),
    setup: z
      .object({
        stage: z.string(),
        error: z.string().optional(),
      })
      .loose()
      .nullish(),
    observed: z
      .object({
        healthy: z.boolean(),
        latencyMs: z.number().optional(),
        connections: z.number().optional(),
        error: z.string().optional(),
      })
      .loose()
      .nullish(),
    ca: z.unknown().optional(),
    backups: z.array(databaseBackupSchema).nullish(),
    publicConnection: z
      .object({
        maskedUri: z.string().optional(),
        cli: z.string().optional(),
      })
      .loose()
      .nullish(),
    connections: z
      .object({
        directUri: z.string().optional(),
        srvUri: z.string().optional(),
        record: z
          .object({
            text: z.string().optional(),
          })
          .loose()
          .nullish(),
      })
      .loose()
      .nullish(),
  })
  .loose();

function formatDatabaseEngine(templateId: string, version?: string): string {
  const label = databaseEngineLabels[templateId] ?? templateId;
  return version ? `${label} ${version}` : label;
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

function formatDatabaseEndpoint(endpoint: z.infer<typeof databaseEndpointSchema>): string {
  const address = `${endpoint.host}:${endpoint.port}`;
  if (!endpoint.status) return address;
  return `${address} (${databaseEndpointStatusLabels[endpoint.status] ?? endpoint.status})`;
}

function formatDatabaseAccess(endpoint: z.infer<typeof databaseEndpointSchema>): string {
  if (endpoint.allowAll) return 'All clients';
  if (endpoint.cidrs?.length) return endpoint.cidrs.join(', ');
  return '—';
}

function formatDatabaseSrv(srv: z.infer<typeof databaseSrvStatusSchema>): string {
  const mode =
    srv.mode === 'cloudflare' ? 'Cloudflare' : srv.mode === 'manual' ? 'Manual' : srv.mode;
  return `${mode} (${databaseSrvStateLabels[srv.state] ?? srv.state})`;
}

function formatDatabaseObservation(
  observed: NonNullable<z.infer<typeof databaseSummarySchema>['observed']>
): string {
  if (!observed.healthy) {
    return observed.error ? `Unhealthy: ${observed.error}` : 'Unhealthy';
  }
  const parts = ['Healthy'];
  if (observed.latencyMs !== undefined) parts.push(`${observed.latencyMs}ms`);
  if (observed.connections !== undefined) {
    parts.push(`${observed.connections} ${observed.connections === 1 ? 'conn' : 'conns'}`);
  }
  return parts.join(' · ');
}

export function renderDatabaseListHuman(data: unknown, columns?: number): string {
  const parsed = z.array(databaseSummarySchema).safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  if (!parsed.data.length) return '(no databases)\n';
  const rows = parsed.data.map((db) => ({
    name: db.name,
    engine: formatDatabaseEngine(db.templateId, db.version),
    status: databaseStatusLabels[db.status] ?? db.status,
    port: db.port,
    endpoint: db.endpoint ? formatDatabaseEndpoint(db.endpoint) : 'Private',
  }));
  return renderResult(rows, columns);
}

const databaseJobResponseSchema = z
  .object({
    id: z.string(),
    nodeId: z.string(),
    operationId: z.string(),
    operation: z
      .object({
        id: z.string(),
        state: z.string(),
        stage: z.string().optional(),
      })
      .loose()
      .optional(),
    observed: z
      .object({
        healthy: z.boolean(),
        latencyMs: z.number().optional(),
        connections: z.number().optional(),
        error: z.string().optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

function formatDatabaseOperationState(state: string): string {
  return state.charAt(0).toUpperCase() + state.slice(1).toLowerCase();
}

export function renderDatabaseJobHuman(data: unknown, columns?: number): string {
  const parsed = databaseJobResponseSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const job = parsed.data;
  const fieldsMap: Record<string, unknown> = {
    id: job.id,
    target: job.nodeId,
    operationId: job.operationId,
    status: job.operation ? formatDatabaseOperationState(job.operation.state) : 'Queued',
    ...(job.operation?.stage ? { stage: job.operation.stage } : {}),
  };
  if (job.observed) {
    fieldsMap.health = formatDatabaseObservation(job.observed);
  }
  return renderResult(fieldsMap, columns);
}

export function renderDatabaseDetailHuman(
  data: unknown,
  caFile?: string,
  columns?: number
): string {
  const parsed = databaseSummarySchema.safeParse(data);
  if (!parsed.success) {
    if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
      const raw = record.parse(data);
      return renderResult(
        {
          ...raw,
          ca: raw.ca ? (caFile ?? 'Use --ca-file PATH to save the certificate.') : 'Unavailable',
        },
        columns
      );
    }
    return renderResult(data, columns);
  }
  const db = parsed.data;
  const fieldsMap: Record<string, unknown> = {
    ...(db.id ? { id: db.id } : {}),
    name: db.name,
    ...(db.slug ? { slug: db.slug } : {}),
    ...(db.nodeId ? { target: db.nodeId } : {}),
    engine: formatDatabaseEngine(db.templateId, db.version),
    status: databaseStatusLabels[db.status] ?? db.status,
    port: db.port,
    ...(db.sslMode ? { tls: db.sslMode } : {}),
    ...(db.dataPath ? { dataPath: db.dataPath } : {}),
    ...(db.username ? { username: db.username } : {}),
    ...(db.databaseName ? { database: db.databaseName } : {}),
    ...(db.reader ? { reader: 'Enabled' } : {}),
    ...(db.backupHours !== undefined
      ? { backupInterval: db.backupHours === 0 ? 'Disabled' : `Every ${db.backupHours}h` }
      : {}),
    ...(db.lastBackupAt ? { lastBackupAt: formatRunTimestamp(db.lastBackupAt) } : {}),
    ...(db.retiredAt ? { retiredAt: formatRunTimestamp(db.retiredAt) } : {}),
    ca: db.ca ? (caFile ?? 'Use --ca-file PATH to save the certificate.') : 'Unavailable',
  };
  if (db.operation) {
    const state = formatDatabaseOperationState(db.operation.state);
    fieldsMap.operation = db.operation.stage
      ? `${db.operation.action} — ${state} (${db.operation.stage})`
      : `${db.operation.action} — ${state}`;
  }
  if (db.setup) {
    fieldsMap.setup = db.setup.error ? `${db.setup.stage}: ${db.setup.error}` : db.setup.stage;
  }
  if (db.observed) {
    fieldsMap.health = formatDatabaseObservation(db.observed);
  }
  if (db.endpoint) {
    fieldsMap.endpoint = formatDatabaseEndpoint(db.endpoint);
    if (db.endpoint.tlsMode) {
      fieldsMap.endpointTls = databaseTlsModeLabels[db.endpoint.tlsMode] ?? db.endpoint.tlsMode;
    }
    if (db.endpoint.tlsExpiresAt) {
      fieldsMap.tlsExpiresAt = formatRunTimestamp(db.endpoint.tlsExpiresAt);
    }
    if (db.endpoint.renewalFailed) {
      fieldsMap.tlsRenewal = 'Failed';
    }
    fieldsMap.endpointAccess = formatDatabaseAccess(db.endpoint);
    if (db.endpoint.firewall) {
      fieldsMap.firewall = databaseFirewallLabels[db.endpoint.firewall] ?? db.endpoint.firewall;
    }
    if (db.endpoint.srv) {
      fieldsMap.srv = formatDatabaseSrv(db.endpoint.srv);
    }
  } else {
    fieldsMap.endpoint = 'Private';
  }
  const publicUri = db.publicConnection?.maskedUri ?? db.connections?.directUri;
  if (publicUri) fieldsMap.publicUri = publicUri;
  if (db.connections?.srvUri) fieldsMap.srvUri = db.connections.srvUri;
  if (db.connections?.record?.text) fieldsMap.srvRecord = db.connections.record.text;

  const summary = renderResult(fieldsMap, columns);
  if (!db.backups?.length) return summary;
  const backupRows = db.backups.map((backup) => ({
    id: backup.id,
    size: formatBytes(backup.bytes),
    createdAt: backup.createdAt ? formatRunTimestamp(backup.createdAt) : '—',
    restored: backup.restoredAt ? formatRunTimestamp(backup.restoredAt) : '—',
  }));
  const width = Math.max(columns ?? process.stdout.columns ?? 100, 24);
  const renderedBackups =
    width < 120
      ? backupRows.map((row) => fields(row, width)).join('\n\n') + '\n'
      : renderResult(backupRows, width);
  return `${summary}Recovery points (${backupRows.length}):\n${renderedBackups}`;
}

export function renderDatabaseBackupsListHuman(data: unknown, columns?: number): string {
  const parsed = z.array(databaseBackupSchema).safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  if (!parsed.data.length) return '(no recovery points)\n';
  const rows = parsed.data.map((backup) => ({
    id: backup.id,
    engine: backup.templateId ? formatDatabaseEngine(backup.templateId, backup.version) : '—',
    size: formatBytes(backup.bytes),
    createdAt: backup.createdAt ? formatRunTimestamp(backup.createdAt) : '—',
    restored: backup.restoredAt ? formatRunTimestamp(backup.restoredAt) : '—',
  }));
  const width = Math.max(columns ?? process.stdout.columns ?? 100, 24);
  if (width < 120) return rows.map((row) => fields(row, width)).join('\n\n') + '\n';
  return renderResult(rows, width);
}

export function renderDatabaseEndpointsListHuman(
  data: unknown,
  columns = process.stdout.columns ?? 100
): string {
  const parsed = z.array(databaseEndpointSchema).safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  if (!parsed.data.length) return '(no published endpoints)\n';
  const width = Math.max(columns, 24);
  const rows = parsed.data.map((endpoint) => ({
    id: endpoint.id ?? '—',
    node: endpoint.nodeId ?? '—',
    endpoint: `${endpoint.host}:${endpoint.port}`,
    status: endpoint.status
      ? (databaseEndpointStatusLabels[endpoint.status] ?? endpoint.status)
      : '—',
    tls: endpoint.tlsMode ? (databaseTlsModeLabels[endpoint.tlsMode] ?? endpoint.tlsMode) : '—',
    access: formatDatabaseAccess(endpoint),
    firewall: endpoint.firewall
      ? (databaseFirewallLabels[endpoint.firewall] ?? endpoint.firewall)
      : '—',
    srv: endpoint.srv ? formatDatabaseSrv(endpoint.srv) : '—',
  }));
  if (width < 140) {
    return rows.map((row) => fields(row, width)).join('\n\n') + '\n';
  }
  return renderResult(rows, width);
}

const pythonEnvironmentStageLabels: Record<string, string> = {
  queued: 'Queued',
  creating: 'Creating',
  installing: 'Installing',
  checking: 'Checking',
  ready: 'Ready',
  failed: 'Failed',
  removing: 'Removing',
  pruned: 'Pruned',
};

const pythonRevisionSchema = z
  .object({
    id: z.string(),
    stage: z.string(),
    pythonVersion: z.string().nullable().optional(),
    packageCount: z.number().nullable().optional(),
    diskBytes: z.number().nullable().optional(),
    createdAt: z.string(),
    finishedAt: z.string().nullable().optional(),
  })
  .loose();

const pythonEnvironmentSummarySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    activeRevisionId: z.string().nullable().optional(),
    pythonVersion: z.string().nullable().optional(),
    latestStage: z.string().nullable().optional(),
    revisionCount: z.number(),
    diskBytes: z.number(),
    deleting: z.boolean().default(false),
  })
  .loose();

const pythonEnvironmentDetailSchema = pythonEnvironmentSummarySchema
  .extend({
    revisions: z.array(pythonRevisionSchema).default([]),
  })
  .loose();

function formatPythonStage(stage?: string | null): string {
  if (!stage) return '—';
  return pythonEnvironmentStageLabels[stage] ?? stage;
}

function formatPythonEnvironmentState(env: z.infer<typeof pythonEnvironmentSummarySchema>): string {
  if (env.deleting) return 'Deleting';
  if (env.activeRevisionId) return 'Active';
  return 'Inactive';
}

export function renderPythonEnvironmentsListHuman(
  data: unknown,
  columns = process.stdout.columns ?? 100
): string {
  const parsed = z.array(pythonEnvironmentSummarySchema).safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  if (!parsed.data.length) return '(no python environments)\n';
  const rows = parsed.data.map((env) => ({
    id: env.id,
    name: env.name,
    python: env.pythonVersion ?? '—',
    stage: formatPythonStage(env.latestStage),
    state: formatPythonEnvironmentState(env),
    revisions: env.revisionCount,
    disk: formatBytes(env.diskBytes),
  }));
  const width = Math.max(columns, 24);
  if (width < 110) return rows.map((row) => fields(row, width)).join('\n\n') + '\n';
  return renderResult(rows, width);
}

export function renderPythonEnvironmentDetailHuman(
  data: unknown,
  columns = process.stdout.columns ?? 100
): string {
  const parsed = pythonEnvironmentDetailSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const env = parsed.data;
  const width = Math.max(columns, 24);
  const summary = renderResult(
    {
      id: env.id,
      name: env.name,
      state: formatPythonEnvironmentState(env),
      pythonVersion: env.pythonVersion ?? '—',
      activeRevision: env.activeRevisionId ?? '—',
      latestStage: formatPythonStage(env.latestStage),
      revisions: env.revisionCount,
      disk: formatBytes(env.diskBytes),
    },
    width
  );
  if (!env.revisions.length) return `${summary}Revisions:\n(no revisions)\n`;
  const revisionRows = env.revisions.map((revision) => ({
    id: revision.id,
    stage: formatPythonStage(revision.stage),
    active: env.activeRevisionId && revision.id === env.activeRevisionId ? 'Yes' : '—',
    python: revision.pythonVersion ?? '—',
    packages: revision.packageCount ?? '—',
    disk:
      revision.diskBytes !== null && revision.diskBytes !== undefined
        ? formatBytes(revision.diskBytes)
        : '—',
    createdAt: formatRunTimestamp(revision.createdAt),
    finishedAt: revision.finishedAt ? formatRunTimestamp(revision.finishedAt) : '—',
  }));
  const renderedRevisions =
    width < 120
      ? revisionRows.map((row) => fields(row, width)).join('\n\n') + '\n'
      : renderResult(revisionRows, width);
  return `${summary}Revisions (${revisionRows.length}):\n${renderedRevisions}`;
}
