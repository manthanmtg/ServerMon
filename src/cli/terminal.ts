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

const scriptRunStatusLabels: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  stopped: 'Stopped',
  timed_out: 'Timed out',
  interrupted: 'Interrupted',
};

const scriptLanguageLabels: Record<string, string> = {
  bash: 'Bash',
  python: 'Python',
  node: 'Node.js',
};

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
      createdAt: run.createdAt,
    },
    columns
  );
}

export function renderEndpointLogsHuman(data: unknown, columns?: number): string {
  const parsed = endpointLogsSchema.safeParse(data);
  if (!parsed.success) return renderResult(data, columns);
  const { slug, total, logs } = parsed.data;
  const summary = `Endpoint: ${escapeText(slug)} (${total} total)`;
  if (!logs.length) return `${summary}\n(no executions)\n`;
  const rows = logs.map((log) => ({
    id: log.id,
    method: log.method,
    status: log.statusCode,
    duration: log.duration !== null && log.duration !== undefined ? `${log.duration}ms` : '—',
    trigger: log.triggeredBy || '—',
    createdAt: log.createdAt,
  }));
  return `${summary}\n${renderResult(rows, columns)}`;
}
