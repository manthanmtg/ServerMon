import { z } from 'zod';
import type { CliCatalog } from '../client';
import type { Credentials } from '../contexts';
import { CliError, cliRequest, scriptLanguageLabels, scriptRunStatusLabels } from './cli-modules';

export const viewLabels = {
  overview: 'Overview',
  fleet: 'Fleet',
  databases: 'Databases',
  scripts: 'Script Runner',
  aiRunner: 'AI Runner',
};
export type DashboardView = keyof typeof viewLabels;
export type ListView = Exclude<DashboardView, 'overview'>;
export type ScriptRunnerSection = 'scripts' | 'runs';

const resources = {
  fleet: 'fleet.nodes',
  databases: 'databases',
  aiRunner: 'ai-runner.runs',
} as const;
const sectionResources = {
  scripts: 'script-runner.scripts',
  runs: 'script-runner.runs',
} as const;

export function hasAction(catalog: CliCatalog, resource: string, action: string) {
  return catalog.resources.some(
    (entry) => entry.name === resource && entry.actions.some(({ name }) => name === action)
  );
}

export function getViews(catalog: CliCatalog): DashboardView[] {
  const views: DashboardView[] = [];
  if (hasAction(catalog, 'system', 'health')) views.push('overview');
  if (hasAction(catalog, resources.fleet, 'list')) views.push('fleet');
  if (
    hasAction(catalog, sectionResources.scripts, 'list') ||
    hasAction(catalog, sectionResources.runs, 'list')
  ) {
    views.push('scripts');
  }
  if (hasAction(catalog, resources.aiRunner, 'list')) views.push('aiRunner');
  if (hasAction(catalog, resources.databases, 'list')) views.push('databases');
  return views;
}

/** The section the Script Runner view opens on, given what the token can read. */
export function defaultSection(catalog: CliCatalog): ScriptRunnerSection {
  return hasAction(catalog, sectionResources.scripts, 'list') ? 'scripts' : 'runs';
}

export function canReadSection(catalog: CliCatalog, section: ScriptRunnerSection) {
  return hasAction(catalog, sectionResources[section], 'list');
}

export function canReadRecord(catalog: CliCatalog, view: ListView, section: ScriptRunnerSection) {
  return hasAction(
    catalog,
    view === 'scripts' ? sectionResources[section] : resources[view],
    'get'
  );
}

const health = z.object({
  status: z.enum(['ok', 'degraded']),
  database: z.string(),
  uptime: z.number(),
  metrics: z.object({ cpu: z.number(), memory: z.number() }).nullable(),
  timestamp: z.string(),
});
const worker = z.object({
  supported: z.boolean(),
  online: z.boolean(),
  runtimes: z.array(z.string()),
});
const database = z.object({
  id: z.string(),
  name: z.string(),
  templateId: z.string(),
  version: z.string(),
  status: z.string(),
  port: z.number(),
  sslMode: z.string(),
  dataPath: z.string().optional(),
  lastBackupAt: z.string().nullish(),
  operation: z.object({ action: z.string(), state: z.string() }).nullish(),
  endpoint: z.object({ host: z.string(), port: z.number() }).nullish(),
});
const node = z.object({
  slug: z.string(),
  name: z.string(),
  status: z.string(),
  lastSeen: z.string().nullish(),
  metrics: z
    .object({
      cpuLoad: z.number().nullish(),
      ramUsedBytes: z.number().nullish(),
      uptimeSeconds: z.number().nullish(),
      capturedAt: z.string(),
    })
    .nullish(),
});
const script = z.object({
  id: z.string(),
  title: z.string(),
  folder: z.string().nullish(),
  language: z.string(),
  updatedAt: z.string(),
});
const aiRun = z.object({
  _id: z.string(),
  workingDirectory: z.string(),
  status: z.string(),
  triggeredBy: z.string(),
  queuedAt: z.string().nullish(),
  startedAt: z.string().nullish(),
  finishedAt: z.string().nullish(),
  exitCode: z.number().nullish(),
});
const run = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  language: z.string(),
  createdAt: z.string(),
  startedAt: z.string().nullish(),
  finishedAt: z.string().nullish(),
  exitCode: z.number().nullish(),
  stopRequestedAt: z.string().nullish(),
});

export interface DashboardRow {
  id: string;
  title: string;
  state: string;
  detail: string;
}

export type DashboardOverview = {
  health: z.infer<typeof health>;
  worker: z.infer<typeof worker> | null;
};

export type DashboardPage = { rows: DashboardRow[]; nextCursor: string | null };
export type DashboardRecord = { title: string; fields: [string, string][] };

function parseReply<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new CliError(
      'INCOMPATIBLE_VERSION',
      'The instance returned an unexpected dashboard response.'
    );
  }
  return result.data;
}

export function formatTime(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toISOString().slice(0, 16).replace('T', ' ') + 'Z';
}

export function formatUptime(seconds?: number | null) {
  if (seconds == null) return '—';
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return days + 'd ' + (hours % 24) + 'h';
  if (hours > 0) return hours + 'h ' + (minutes % 60) + 'm';
  return minutes + 'm';
}

function action(
  credentials: Credentials,
  resource: string,
  name: string,
  input: object,
  signal: AbortSignal
) {
  return cliRequest(credentials, '/resources/' + resource + '/' + name, input, signal);
}

export async function readOverview(
  credentials: Credentials,
  catalog: CliCatalog,
  signal: AbortSignal
): Promise<DashboardOverview> {
  const [snapshot, runner] = await Promise.all([
    action(credentials, 'system', 'health', {}, signal),
    hasAction(catalog, 'script-runner', 'status')
      ? action(credentials, 'script-runner', 'status', {}, signal).catch((error: unknown) => {
          if (error instanceof CliError && error.code === 'INVALID_TOKEN') throw error;
          return null;
        })
      : null,
  ]);
  return {
    health: parseReply(health, snapshot.data),
    worker: runner ? parseReply(worker, runner.data) : null,
  };
}

export async function readPage(
  credentials: Credentials,
  view: ListView,
  section: ScriptRunnerSection,
  page: { count: number; cursor?: string },
  signal: AbortSignal
): Promise<DashboardPage> {
  const resource = view === 'scripts' ? sectionResources[section] : resources[view];
  const response = await action(
    credentials,
    resource,
    'list',
    {
      limit: page.count,
      ...(view === 'databases' && { node: credentials.databaseNode }),
      ...(page.cursor && { cursor: page.cursor }),
    },
    signal
  );
  const nextCursor = response.meta.nextCursor ?? null;
  switch (view === 'scripts' ? section : view) {
    case 'databases':
      return {
        nextCursor,
        rows: parseReply(z.array(database), response.data).map((db) => ({
          id: db.id,
          title: db.name,
          state: db.status,
          detail: db.templateId + ' ' + db.version,
        })),
      };
    case 'fleet':
      return {
        nextCursor,
        rows: parseReply(z.array(node), response.data).map((entry) => ({
          id: entry.slug,
          title: entry.name,
          state: entry.status,
          detail: formatTime(entry.lastSeen),
        })),
      };
    case 'scripts':
      return {
        nextCursor,
        rows: parseReply(z.array(script), response.data).map((entry) => ({
          id: entry.id,
          title: entry.title,
          state: scriptLanguageLabels[entry.language] ?? entry.language,
          detail: entry.folder?.trim() || '—',
        })),
      };
    case 'aiRunner':
      return {
        nextCursor,
        rows: parseReply(z.array(aiRun), response.data).map((entry) => ({
          id: entry._id,
          title: entry._id,
          state: entry.status,
          detail: formatTime(entry.queuedAt),
        })),
      };
    case 'runs':
      return {
        nextCursor,
        rows: parseReply(z.array(run), response.data).map((entry) => ({
          id: entry.id,
          title: entry.title,
          state: entry.status,
          detail: formatTime(entry.createdAt),
        })),
      };
  }
}

export async function readRecord(
  credentials: Credentials,
  view: ListView,
  section: ScriptRunnerSection,
  id: string,
  signal: AbortSignal
): Promise<DashboardRecord> {
  const resource = view === 'scripts' ? sectionResources[section] : resources[view];
  const response = await action(
    credentials,
    resource,
    'get',
    view === 'fleet'
      ? { slug: id }
      : view === 'databases'
        ? { id, node: credentials.databaseNode }
        : { id },
    signal
  );
  switch (view === 'scripts' ? section : view) {
    case 'databases': {
      const db = parseReply(database, response.data);
      return {
        title: db.name,
        fields: [
          ['Target', credentials.databaseNode ?? 'hub'],
          ['ID', db.id],
          ['Status', db.status],
          ['Engine', db.templateId + ' ' + db.version],
          ['Local port', String(db.port)],
          ['TLS', db.sslMode],
          ['Data directory', db.dataPath ?? '—'],
          ['Endpoint', db.endpoint ? db.endpoint.host + ':' + db.endpoint.port : 'Private'],
          ['Last backup', formatTime(db.lastBackupAt)],
          ['Operation', db.operation ? db.operation.action + ' ' + db.operation.state : '—'],
        ],
      };
    }
    case 'fleet': {
      const entry = parseReply(node, response.data);
      const metrics = entry.metrics;
      return {
        title: entry.name,
        fields: [
          ['Node', entry.slug],
          ['Status', entry.status],
          ['Last seen', formatTime(entry.lastSeen)],
          ['CPU', metrics?.cpuLoad == null ? '—' : metrics.cpuLoad.toFixed(1) + '%'],
          [
            'RAM used',
            metrics?.ramUsedBytes == null
              ? '—'
              : (metrics.ramUsedBytes / 1024 ** 2).toFixed(0) + ' MiB',
          ],
          ['Uptime', formatUptime(metrics?.uptimeSeconds)],
          ['Metrics captured', formatTime(metrics?.capturedAt)],
        ],
      };
    }
    case 'scripts': {
      const entry = parseReply(script, response.data);
      return {
        title: entry.title,
        fields: [
          ['ID', entry.id],
          ['Language', scriptLanguageLabels[entry.language] ?? entry.language],
          ['Folder', entry.folder?.trim() || '—'],
          ['Updated', formatTime(entry.updatedAt)],
        ],
      };
    }
    case 'aiRunner': {
      const entry = parseReply(aiRun, response.data);
      return {
        title: 'AI Runner run',
        fields: [
          ['ID', entry._id],
          ['Status', entry.status],
          ['Trigger', entry.triggeredBy],
          ['Workspace path', entry.workingDirectory],
          ['Queued', formatTime(entry.queuedAt)],
          ['Started', formatTime(entry.startedAt)],
          ['Finished', formatTime(entry.finishedAt)],
          ['Exit code', entry.exitCode == null ? '—' : String(entry.exitCode)],
        ],
      };
    }
    case 'runs': {
      const entry = parseReply(run, response.data);
      return {
        title: entry.title,
        fields: [
          ['ID', entry.id],
          ['Status', scriptRunStatusLabels[entry.status] ?? entry.status],
          ['Language', scriptLanguageLabels[entry.language] ?? entry.language],
          ['Created', formatTime(entry.createdAt)],
          ['Started', formatTime(entry.startedAt)],
          ['Finished', formatTime(entry.finishedAt)],
          ['Exit code', String(entry.exitCode ?? '—')],
          ['Stop requested', formatTime(entry.stopRequestedAt)],
        ],
      };
    }
  }
}
