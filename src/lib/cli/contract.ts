import { z } from 'zod';
import { NODE_STATUSES } from '../fleet/enums';
import { MANAGED_APP_STATUSES } from '../../modules/apps/types';
import { ENDPOINT_METHODS, ENDPOINT_TYPES } from '../../modules/endpoints/types';
import {
  MAX_SCRIPT_FOLDER_LENGTH,
  RUN_STATUSES,
  SCHEDULE_MAX_MINUTES,
  SCHEDULE_MINUTES_STEP,
  SCRIPT_LANGUAGES,
} from '../../modules/script-runner/types';
import { calendarTimePattern, isNamedTimeZone } from '../script-runner/calendar';
import { scriptInput } from '../script-runner/schemas';
import { databaseResources, hostingActions } from './database-contract';
import { aiRunnerResources } from './ai-runner-contract';
import { fuzzyScore, rankFuzzyMatches } from './fuzzy';
import { CLI_PERMISSIONS, type CliPermission } from './token-settings';

export const CLI_API_VERSION = 1;
export const CLI_API_PATH = '/api/cli/v1';
/** Client release version — pinned against package.json by the release test. */
export const CLI_CLIENT_VERSION = '0.1.64';
export const CLI_INPUT_LIMIT = 128 * 1024;
export const CLI_TOKEN_PATTERN = /^servermon_pat_[A-Za-z0-9_-]{43}$/;

export const nodeSlug = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const nodeListInput = z.strictObject({
  status: z.enum(NODE_STATUSES).optional().describe('Computed node status'),
  limit: z.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(256).optional(),
});
export const nodeInput = z.strictObject({ slug: nodeSlug });
export const healthInput = z.strictObject({});
const rebootInput = z.strictObject({
  confirm: z.literal(true).describe('Explicit confirmation to reboot this ServerMon host'),
});
const listLimit = z.number().int().min(1).max(100).default(50);
const cursorPage = {
  limit: listLimit,
  cursor: z.string().min(1).max(1024).optional(),
};
const uuid = z.uuid().transform((id) => id.toLowerCase());
export const appStatus = z.enum(MANAGED_APP_STATUSES);
export const appListInput = z.strictObject({
  ...cursorPage,
  status: appStatus.optional().describe('Stored deployment status'),
});
const appInput = z.strictObject({ slug: nodeSlug });
const appDeployInput = z.strictObject({
  slug: nodeSlug,
  confirm: z.literal(true).describe('Explicit confirmation to deploy this app'),
});
const appRollbackInput = z.strictObject({
  slug: nodeSlug,
  releaseId: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .describe('Target release id, listed by servermon get apps'),
  confirm: z.literal(true).describe('Explicit confirmation to roll back this app'),
});
const appDeleteInput = z.strictObject({
  slug: nodeSlug,
  confirm: z.literal(true).describe('Explicit confirmation to delete this app'),
});
const appOperationInput = z.strictObject({
  id: z
    .string()
    .regex(/^op_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    .describe('App operation id (op_<uuid>) returned by deploy, rollback, or delete'),
});
export const endpointSlug = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const endpointMethod = z.enum(ENDPOINT_METHODS);
export const endpointType = z.enum(ENDPOINT_TYPES);
export const endpointListInput = z.strictObject({
  ...cursorPage,
  method: endpointMethod.optional(),
  type: endpointType.optional(),
});
const endpointInput = z.strictObject({ slug: endpointSlug });
const endpointObjectId = z.string().regex(/^[a-f0-9]{24}$/i);
const endpointScriptLang = z.enum(['python', 'bash', 'node']);
const endpointLogicConfig = z.strictObject({
  requestSchema: z.string().max(50_000).optional(),
  responseMapping: z.string().max(50_000).optional(),
  handlerCode: z.string().max(100_000).optional(),
});
const endpointWebhookConfig = z.strictObject({
  targetUrl: z.string().url(),
  method: endpointMethod.optional(),
  forwardHeaders: z.boolean().optional(),
  transformBody: z.string().max(50_000).optional(),
});
const endpointRecord = {
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).optional(),
  method: endpointMethod,
  endpointType: endpointType,
  scriptLang: endpointScriptLang.optional(),
  scriptContent: z.string().max(100_000).optional(),
  logicConfig: endpointLogicConfig.optional(),
  webhookConfig: endpointWebhookConfig.optional(),
  envVars: z.record(z.string(), z.string()).optional(),
  auth: z.enum(['public', 'token']).optional(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  enabled: z.boolean().optional(),
  timeout: z.number().int().min(1000).max(120_000).optional(),
  responseHeaders: z.record(z.string(), z.string()).optional(),
};
export const endpointCreateInput = z.strictObject({
  ...endpointRecord,
  slug: endpointSlug.optional(),
});
export const endpointUpdateInput = z
  .strictObject({
    slug: endpointSlug,
    name: endpointRecord.name.optional(),
    description: endpointRecord.description,
    method: endpointMethod.optional(),
    endpointType: endpointType.optional(),
    scriptLang: endpointScriptLang.optional(),
    scriptContent: endpointRecord.scriptContent,
    logicConfig: endpointLogicConfig.optional(),
    webhookConfig: endpointWebhookConfig.optional(),
    envVars: endpointRecord.envVars,
    auth: endpointRecord.auth,
    tags: endpointRecord.tags,
    enabled: endpointRecord.enabled,
    timeout: endpointRecord.timeout,
    responseHeaders: endpointRecord.responseHeaders,
  })
  .refine(
    (input) => Object.entries(input).some(([key, value]) => key !== 'slug' && value !== undefined),
    'Provide at least one field to update.'
  );
const endpointToggleInput = z.strictObject({ slug: endpointSlug });
const endpointDeleteInput = z.strictObject({
  slug: endpointSlug,
  confirm: z.literal(true).describe('Explicit confirmation to delete this endpoint'),
});
const endpointDuplicateInput = z.strictObject({ slug: endpointSlug });
export const endpointLogInput = z.strictObject({
  slug: endpointSlug,
  limit: listLimit,
  cursor: z.coerce.number().int().min(0).optional(),
  status: z.enum(['success', 'error']).optional(),
});
const endpointOutputInput = z.strictObject({
  slug: endpointSlug,
  executionId: endpointObjectId,
});
export const pythonEnvironmentListInput = z.strictObject(cursorPage);
const pythonEnvironmentInput = z.strictObject({ id: uuid });
const diskInput = z.strictObject({ mount: z.string().min(1).max(4096) });
const pid = z.number().int().min(1).max(2147483647);
const processInput = z.strictObject({
  pid: z.union([
    pid,
    z
      .string()
      .regex(/^[1-9][0-9]{0,9}$/)
      .transform(Number)
      .pipe(pid),
  ]),
});
export const processListInput = z.strictObject({
  limit: listLimit,
  sort: z.enum(['cpu', 'memory']).default('cpu'),
  search: z.string().trim().min(1).max(128).optional().describe('Process name or exact PID'),
});
export const savedScriptListInput = z.strictObject({
  ...cursorPage,
  language: z.enum(SCRIPT_LANGUAGES).optional(),
});
export const scriptRunListInput = z.strictObject({
  ...cursorPage,
  status: z.enum(RUN_STATUSES).optional(),
  scriptId: uuid.optional(),
});
const scriptItemInput = z.strictObject({ id: uuid });
export const scriptMetadataUpdateInput = z
  .strictObject({
    id: uuid,
    title: z.string().trim().min(1).max(80).optional(),
    folder: z.string().trim().max(MAX_SCRIPT_FOLDER_LENGTH).optional(),
  })
  .refine(
    ({ title, folder }) => title !== undefined || folder !== undefined,
    'Provide a title or folder.'
  );
export const scriptCreateInput = scriptInput.strict();
export function hasScriptEditFields(input: object) {
  return Object.keys(input).some((key) => !['id', 'title', 'folder'].includes(key));
}

export const scriptEditInput = scriptInput
  .partial()
  .extend({
    id: uuid,
    language: scriptInput.shape.language.removeDefault().optional(),
    args: scriptInput.shape.args.removeDefault().optional(),
    env: scriptInput.shape.env.removeDefault().optional(),
    timeoutSeconds: scriptInput.shape.timeoutSeconds.removeDefault().optional(),
  })
  .strict()
  .refine(hasScriptEditFields, 'Provide a script definition field to change.');
export const scriptUpdateInput = z.union([scriptMetadataUpdateInput, scriptEditInput]);
// Allow source, base64 attachments, and JSON escaping for a full script definition.
export const scriptDefinitionInputLimit = 4 * 1024 * 1024;
const scriptStartInput = z.strictObject({
  scriptId: uuid,
  confirm: z.literal(true).describe('Explicit confirmation to run this script'),
});
const scriptRerunInput = z.strictObject({
  rerunOf: uuid,
  confirm: z.literal(true).describe('Explicit confirmation to rerun this run'),
});
const scriptDeleteInput = z.strictObject({
  id: uuid,
  confirm: z.literal(true).describe('Explicit confirmation to delete this saved script'),
});
const scheduleCalendarInput = z.strictObject({
  frequency: z.enum(['daily', 'weekdays']),
  time: z.string().regex(calendarTimePattern, 'Enter a time in HH:MM format.'),
  timeZone: z.string().trim().max(100).refine(isNamedTimeZone, 'Choose a named timezone.'),
});
const scriptScheduleUpdateInput = z.union([
  z.strictObject({
    id: uuid,
    enabled: z.boolean(),
    intervalMinutes: z
      .number()
      .int()
      .min(SCHEDULE_MINUTES_STEP)
      .max(SCHEDULE_MAX_MINUTES)
      .multipleOf(SCHEDULE_MINUTES_STEP, 'Enter an interval in five-minute increments.'),
  }),
  z.strictObject({ id: uuid, enabled: z.boolean(), calendar: scheduleCalendarInput }),
]);
const scriptScheduleDeleteInput = z.strictObject({
  id: uuid,
  confirm: z.literal(true).describe('Explicit confirmation to remove this schedule'),
});
const runOutputInput = z.strictObject({
  id: uuid,
  cursor: z.coerce
    .number()
    .int()
    .min(0)
    .max(8 * 1024 * 1024)
    .optional(),
});

export type CliScope = CliPermission;
type CliAccess = { permissions: readonly CliPermission[] };

export function canUseCliScope(access: CliAccess, scope: CliScope) {
  return access.permissions.includes(scope);
}

/**
 * The agent-facing permission contract. Every CLI action declares exactly one
 * of the three global scopes. Published in the capabilities
 * catalog so agents can read the rules instead of guessing them.
 */
export const cliPermissionContract = {
  model: 'rwx',
  scopes: CLI_PERMISSIONS,
  rules: {
    read: 'Observe host and service state. Never changes anything.',
    write: 'Modify stored records such as runner configuration and schedules.',
    execute:
      'Open interactive shells on the instance or Fleet nodes, queue, trigger, or stop host work, manage runnable script definitions, and read protected code, captured output, or AI Runner details.',
  },
  confirmation:
    'Actions that queue or trigger host work require explicit --yes/-y: system.reboot, apps deploy/rollback/delete, endpoints.delete, script-runner.scripts start/delete, script-runner.runs rerun, schedule removal, database hosting and lifecycle changes, and AI Runner actions marked as requiring confirmation in discovery.',
  enforcement:
    'Every action declares exactly one scope. A token carries any subset of the three permissions. A missing permission returns INSUFFICIENT_SCOPE (HTTP 403, exit 4), and discovery hides actions the token cannot use.',
  modules: 'The same three scopes apply to every resource. No module has special permissions.',
} as const;

const localUpdateTarget = z.enum(['servermon', 'agent']);
const updateRunLookupId = z
  .string()
  .regex(/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9]{1,20})$/i)
  .transform((value) => (/^[0-9]+$/.test(value) ? value : value.toLowerCase()));
const updateScheduleTime = z
  .string()
  .regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm time')
  .transform((value) => {
    const [hour, minute] = value.split(':');
    return `${String(Number(hour)).padStart(2, '0')}:${String(Number(minute)).padStart(2, '0')}`;
  });
const updateScheduleTimezone = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => isNamedTimeZone(value), 'Invalid timezone');

const servermonUpdatesStatusInput = z.strictObject({
  target: localUpdateTarget.optional(),
});
const servermonUpdatesStartInput = z.strictObject({
  target: localUpdateTarget,
  runId: uuid,
  confirm: z.literal(true).describe('Explicit confirmation to start a local update'),
});
const servermonUpdatesHistoryInput = z.strictObject({
  target: localUpdateTarget.optional(),
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(1024).optional(),
});
const servermonUpdatesRunInput = z.strictObject({
  runId: updateRunLookupId,
});
const servermonUpdatesScheduleShowInput = z.strictObject({
  target: localUpdateTarget.optional(),
});
const servermonUpdatesScheduleSetInput = z.strictObject({
  target: localUpdateTarget,
  time: updateScheduleTime,
  timezone: updateScheduleTimezone,
  confirm: z.literal(true).describe('Explicit confirmation to update the daily update schedule'),
});
const servermonUpdatesScheduleDisableInput = z.strictObject({
  target: localUpdateTarget,
  confirm: z.literal(true).describe('Explicit confirmation to disable the daily update schedule'),
});

export const servermonUpdatesResources = [
  {
    name: 'servermon.updates',
    description: 'ServerMon app and local agent updates and daily schedules',
    actions: [
      {
        name: 'status',
        key: 'updates.status',
        scope: 'read',
        description: 'Inspect readiness, schedule state, and latest run for app and local agent',
        usage: 'servermon updates status [app|agent]',
        schema: servermonUpdatesStatusInput,
      },
      {
        name: 'start',
        key: 'updates.start',
        scope: 'execute',
        description: 'Start a managed ServerMon app or local agent update',
        usage: 'servermon updates start <app|agent> --yes',
        confirmation: true,
        schema: servermonUpdatesStartInput,
      },
      {
        name: 'history',
        key: 'updates.history',
        scope: 'read',
        description: 'List local ServerMon app and agent update history',
        usage: 'servermon updates history [app|agent] [--limit N] [--cursor CURSOR]',
        schema: servermonUpdatesHistoryInput,
      },
      {
        name: 'show',
        key: 'updates.show',
        scope: 'read',
        description: 'Show one local ServerMon app or agent update run',
        usage: 'servermon updates show <run-id>',
        idField: 'runId',
        schema: servermonUpdatesRunInput,
      },
      {
        name: 'logs',
        key: 'updates.logs',
        scope: 'execute',
        description: 'Read a bounded log snapshot for a local ServerMon app or agent update run',
        usage: 'servermon updates logs <run-id>',
        idField: 'runId',
        schema: servermonUpdatesRunInput,
      },
      {
        name: 'schedule-show',
        key: 'updates.schedule-show',
        scope: 'read',
        description: 'Show daily auto-update schedules for app or local agent',
        usage: 'servermon updates schedule show [app|agent]',
        schema: servermonUpdatesScheduleShowInput,
      },
      {
        name: 'schedule-set',
        key: 'updates.schedule-set',
        scope: 'execute',
        description: 'Set and enable the daily auto-update schedule for app or local agent',
        usage: 'servermon updates schedule set <app|agent> --time HH:mm --timezone ZONE --yes',
        confirmation: true,
        schema: servermonUpdatesScheduleSetInput,
      },
      {
        name: 'schedule-disable',
        key: 'updates.schedule-disable',
        scope: 'execute',
        description: 'Disable the daily auto-update schedule for app or local agent',
        usage: 'servermon updates schedule disable <app|agent> --yes',
        confirmation: true,
        schema: servermonUpdatesScheduleDisableInput,
      },
    ],
  },
] as const;

const cronId = z.string().min(1).max(256);
const cronField = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[^\s]+$/);
const cronCommand = z
  .string()
  .trim()
  .min(1)
  .max(8192)
  .regex(/^[^\r\n]+$/);
const cronFields = {
  minute: cronField,
  hour: cronField,
  dayOfMonth: cronField,
  month: cronField,
  dayOfWeek: cronField,
  command: cronCommand,
};
const cronCreateInput = z.strictObject(cronFields);
const cronUpdateInput = z
  .strictObject({
    id: cronId,
    ...(Object.fromEntries(
      Object.entries(cronFields).map(([key, schema]) => [key, schema.optional()])
    ) as { [K in keyof typeof cronFields]: z.ZodOptional<(typeof cronFields)[K]> }),
    enabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 1, 'Provide a field to update.');
const cronItemInput = z.strictObject({ id: cronId });
const cronConfirmInput = z.strictObject({ id: cronId, confirm: z.literal(true) });

const resources = [
  {
    name: 'crons',
    description: 'Host cron jobs and manual run history (commands and output are sensitive)',
    actions: [
      {
        name: 'list',
        key: 'crons.list',
        scope: 'execute',
        description: 'Read the cron snapshot',
        schema: healthInput,
      },
      {
        name: 'get',
        key: 'crons.get',
        scope: 'execute',
        description: 'Read a cron job',
        schema: cronItemInput,
        idField: 'id',
      },
      {
        name: 'create',
        key: 'crons.create',
        scope: 'execute',
        description: 'Create a job in the current user crontab',
        schema: cronCreateInput,
      },
      {
        name: 'update',
        key: 'crons.update',
        scope: 'execute',
        description: 'Update a current user cron job',
        schema: cronUpdateInput,
        idField: 'id',
      },
      {
        name: 'delete',
        key: 'crons.delete',
        scope: 'execute',
        description: 'Delete a current user cron job',
        schema: cronConfirmInput,
        idField: 'id',
        confirmation: true,
      },
      {
        name: 'start',
        key: 'crons.start',
        scope: 'execute',
        description: 'Run a user cron job now',
        schema: cronConfirmInput,
        idField: 'id',
        confirmation: true,
      },
      {
        name: 'runs',
        key: 'crons.runs',
        scope: 'execute',
        description: 'Read manual run history for a job',
        schema: cronItemInput,
        idField: 'id',
      },
    ],
  },
  {
    name: 'system',
    description: 'ServerMon instance health',
    actions: [
      {
        name: 'health',
        key: 'system.health',
        scope: 'read',
        description: 'Read the current health snapshot',
        schema: healthInput,
      },
      {
        name: 'reboot',
        key: 'system.reboot',
        scope: 'execute',
        description: 'Request a reboot of the ServerMon host with explicit confirmation',
        confirmation: true,
        schema: rebootInput,
      },
    ],
  },
  {
    name: 'fleet.nodes',
    description: 'Fleet nodes and reported metrics',
    actions: [
      {
        name: 'list',
        key: 'nodes.list',
        scope: 'read',
        description: 'List nodes in slug order',
        schema: nodeListInput,
        filters: ['status'],
      },
      {
        name: 'get',
        key: 'nodes.get',
        scope: 'read',
        description: 'Read one node by slug',
        schema: nodeInput,
        idField: 'slug',
      },
      {
        name: 'metrics',
        key: 'nodes.metrics',
        scope: 'read',
        description: 'Read the latest heartbeat metrics',
        schema: nodeInput,
        idField: 'slug',
      },
      ...hostingActions,
    ],
  },
  {
    name: 'apps',
    description: 'Managed apps and deployment status',
    actions: [
      {
        name: 'list',
        key: 'apps.list',
        scope: 'read',
        description: 'List managed apps in slug order',
        schema: appListInput,
        filters: ['status'],
      },
      {
        name: 'get',
        key: 'apps.get',
        scope: 'read',
        description: 'Read the deployment summary for an app by slug',
        schema: appInput,
        idField: 'slug',
      },
      {
        name: 'deploy',
        key: 'apps.deploy',
        scope: 'execute',
        description: 'Queue a deployment of the app to its latest source',
        schema: appDeployInput,
        idField: 'slug',
      },
      {
        name: 'rollback',
        key: 'apps.rollback',
        scope: 'execute',
        description: 'Queue a rollback of the app to a previous release',
        usage: 'servermon run apps rollback SLUG --release RELEASE_ID -y',
        schema: appRollbackInput,
        idField: 'slug',
      },
      {
        name: 'delete',
        key: 'apps.delete',
        scope: 'execute',
        description: 'Queue deletion of the app and its resources',
        schema: appDeleteInput,
        idField: 'slug',
      },
    ],
  },
  {
    name: 'apps.operations',
    description: 'Managed app deployment operations',
    actions: [
      {
        name: 'get',
        key: 'apps.operations.get',
        scope: 'read',
        description: 'Read the status and phase of one app operation by id',
        schema: appOperationInput,
        idField: 'id',
      },
    ],
  },
  {
    name: 'endpoints',
    description: 'Custom endpoint inventory and execution status',
    actions: [
      {
        name: 'list',
        key: 'endpoints.list',
        scope: 'read',
        description: 'List custom endpoints in slug order',
        schema: endpointListInput,
        filters: ['method', 'type'],
      },
      {
        name: 'get',
        key: 'endpoints.get',
        scope: 'read',
        description: 'Read endpoint metadata and execution counts by slug',
        schema: endpointInput,
        idField: 'slug',
      },
      {
        name: 'logs',
        key: 'endpoints.logs',
        scope: 'read',
        description: 'List recent executions of an endpoint with status metadata',
        schema: endpointLogInput,
        idField: 'slug',
        filters: ['status'],
      },
      {
        name: 'output',
        key: 'endpoints.output',
        scope: 'execute',
        description:
          'Read the full content of one endpoint execution, including captured stdout and bodies',
        schema: endpointOutputInput,
        idField: 'slug',
      },
      {
        name: 'create',
        key: 'endpoints.create',
        scope: 'write',
        description: 'Create an endpoint from a JSON record',
        schema: endpointCreateInput,
      },
      {
        name: 'update',
        key: 'endpoints.update',
        scope: 'write',
        description: 'Update endpoint fields from a JSON record with the slug inside',
        schema: endpointUpdateInput,
      },
      {
        name: 'enable',
        key: 'endpoints.enable',
        scope: 'write',
        description: 'Enable an endpoint',
        schema: endpointToggleInput,
        idField: 'slug',
      },
      {
        name: 'disable',
        key: 'endpoints.disable',
        scope: 'write',
        description: 'Disable an endpoint',
        schema: endpointToggleInput,
        idField: 'slug',
      },
      {
        name: 'duplicate',
        key: 'endpoints.duplicate',
        scope: 'write',
        description: 'Duplicate an endpoint as a disabled copy',
        schema: endpointDuplicateInput,
        idField: 'slug',
      },
      {
        name: 'delete',
        key: 'endpoints.delete',
        scope: 'execute',
        description: 'Delete an endpoint',
        schema: endpointDeleteInput,
        idField: 'slug',
        confirmation: true,
      },
    ],
  },
  {
    name: 'python-environments',
    description: 'Python environments on the ServerMon host',
    actions: [
      {
        name: 'list',
        key: 'python-environments.list',
        scope: 'read',
        description: 'List Python environments in name order',
        schema: pythonEnvironmentListInput,
      },
      {
        name: 'get',
        key: 'python-environments.get',
        scope: 'read',
        description: 'Read one Python environment and its revision status by ID',
        schema: pythonEnvironmentInput,
        idField: 'id',
      },
    ],
  },
  {
    name: 'disk',
    description: 'Host filesystem usage and physical disk health',
    actions: [
      {
        name: 'list',
        key: 'disk.list',
        scope: 'read',
        description: 'List mounted filesystems and their usage',
        schema: healthInput,
      },
      {
        name: 'get',
        key: 'disk.get',
        scope: 'read',
        description: 'Read filesystem usage at an exact mount point',
        schema: diskInput,
        idField: 'mount',
      },
      {
        name: 'health',
        key: 'disk.health',
        scope: 'read',
        description: 'Read storage device SMART status and temperature when available',
        schema: healthInput,
      },
    ],
  },
  {
    name: 'processes',
    description: 'Host process inventory and resource usage',
    actions: [
      {
        name: 'list',
        key: 'processes.list',
        scope: 'read',
        description: 'List current processes, ranked by CPU or memory usage',
        schema: processListInput,
        filters: ['sort', 'search'],
      },
      {
        name: 'get',
        key: 'processes.get',
        scope: 'read',
        description: 'Read the current process at a given PID',
        schema: processInput,
        idField: 'pid',
      },
      {
        name: 'summary',
        key: 'processes.summary',
        scope: 'read',
        description: 'Read host process counts by state',
        schema: healthInput,
      },
    ],
  },
  {
    name: 'script-runner',
    description: 'Script Runner worker status',
    actions: [
      {
        name: 'status',
        key: 'scripts.status',
        scope: 'read',
        description: 'Read Script Runner worker availability and runtimes',
        schema: healthInput,
      },
    ],
  },
  {
    name: 'script-runner.scripts',
    description: 'Saved Script Runner records',
    actions: [
      {
        name: 'list',
        key: 'scripts.list',
        scope: 'read',
        description: 'List saved scripts in title order',
        schema: savedScriptListInput,
        filters: ['language'],
      },
      {
        name: 'get',
        key: 'scripts.get',
        scope: 'read',
        description: 'Read saved script metadata by ID',
        schema: scriptItemInput,
        idField: 'id',
      },
      {
        name: 'source',
        key: 'scripts.source',
        scope: 'execute',
        description: 'Read the saved script source and execution settings',
        schema: scriptItemInput,
        idField: 'id',
        usage: 'servermon get script-runner.scripts ID --source',
      },
      {
        name: 'create',
        key: 'scripts.create',
        scope: 'execute',
        description: 'Create a saved script from a JSON definition',
        schema: scriptCreateInput,
        inputLimit: scriptDefinitionInputLimit,
      },
      {
        name: 'schedule',
        key: 'scripts.schedule',
        scope: 'read',
        description: 'Read the schedule attached to a saved script',
        schema: scriptItemInput,
        idField: 'id',
      },
      {
        name: 'update',
        key: 'scripts.update',
        scope: 'write',
        description: 'Update the title or folder of a saved script',
        schema: scriptMetadataUpdateInput,
        idField: 'id',
      },
      {
        name: 'edit',
        key: 'scripts.edit',
        scope: 'execute',
        description: 'Patch the source or execution settings of a saved script',
        schema: scriptEditInput,
        idField: 'id',
        inputLimit: scriptDefinitionInputLimit,
        usage: 'servermon update script-runner.scripts ID --input FILE',
      },
      {
        name: 'start',
        key: 'scripts.start',
        scope: 'execute',
        description: 'Queue a run of a saved script on the script worker',
        schema: scriptStartInput,
        idField: 'scriptId',
      },
      {
        name: 'delete',
        key: 'scripts.delete',
        scope: 'execute',
        description: 'Delete a saved script and its schedule',
        schema: scriptDeleteInput,
        idField: 'id',
      },
    ],
  },
  {
    name: 'script-runner.runs',
    description: 'Script Runner status and run history',
    actions: [
      {
        name: 'list',
        key: 'runs.list',
        scope: 'read',
        description: 'List script runs from newest to oldest',
        schema: scriptRunListInput,
        filters: ['status', 'scriptId'],
      },
      {
        name: 'get',
        key: 'runs.get',
        scope: 'read',
        description: 'Read the status of one run by ID',
        schema: scriptItemInput,
        idField: 'id',
      },
      {
        name: 'stop',
        key: 'runs.stop',
        scope: 'execute',
        description: 'Request that Script Runner stop a queued or active run',
        schema: scriptItemInput,
        idField: 'id',
      },
      {
        name: 'rerun',
        key: 'runs.rerun',
        scope: 'execute',
        description: 'Queue a rerun of a previous script run',
        schema: scriptRerunInput,
        idField: 'rerunOf',
        confirmation: true,
      },
      {
        name: 'output',
        key: 'runs.output',
        scope: 'execute',
        description: 'Read the captured output of a script run',
        schema: runOutputInput,
        idField: 'id',
      },
    ],
  },
  {
    name: 'script-runner.schedules',
    description: 'Saved Script Runner schedules',
    actions: [
      {
        name: 'update',
        key: 'schedules.update',
        scope: 'write',
        description: 'Enable, disable, or change the schedule of a saved script',
        schema: scriptScheduleUpdateInput,
        idField: 'id',
      },
      {
        name: 'delete',
        key: 'schedules.delete',
        scope: 'write',
        description: 'Remove the schedule from a saved script',
        schema: scriptScheduleDeleteInput,
        idField: 'id',
      },
    ],
  },
  ...databaseResources,
  ...aiRunnerResources,
  ...servermonUpdatesResources,
] as const;

export function hasCliResource(resource: string) {
  return resources.some((candidate) => candidate.name === resource);
}

export function assertCliResource(resource: string, command?: string, extraTokens: string[] = []) {
  const entry = resources.find((candidate) => candidate.name === resource);
  if (!entry) {
    const suggestions = getCliResourceSuggestions(resource, command, extraTokens);
    throw new CliError(
      'RESOURCE_UNKNOWN',
      suggestions.length
        ? 'Unknown resource "' + resource + '". Did you mean one of these?'
        : 'Unknown resource "' + resource + '". Run servermon modules.',
      suggestions
    );
  }
  return entry;
}

export function findCliAction(
  resource: string,
  action: string,
  command?: string,
  extraTokens: string[] = []
) {
  const entry = assertCliResource(resource, command, extraTokens);
  const descriptor = entry.actions.find((candidate) => candidate.name === action);
  if (!descriptor) {
    const fuzzy = getCliActionSuggestions(action, resource);
    const suggestions = fuzzy.length
      ? fuzzy
      : entry.actions.slice(0, 3).map((candidate) => actionUsage(entry, candidate));
    throw new CliError(
      'ACTION_UNKNOWN',
      fuzzy.length
        ? 'Unknown action "' + action + '" for ' + resource + '. Did you mean one of these?'
        : suggestions.length
          ? 'Action "' +
            action +
            '" is unavailable for ' +
            resource +
            '. Run servermon describe ' +
            resource +
            '.'
          : 'Unknown action "' + action + '". Run servermon describe ' + resource + '.',
      suggestions
    );
  }
  return descriptor;
}

interface StaticCliCommand {
  usage: string;
  terms: readonly string[];
}

export const CLI_STATIC_COMMANDS: readonly StaticCliCommand[] = [
  {
    usage:
      'servermon create databases --name NAME --engine mongo --publish --hostname HOST --allow CIDR --manage-firewall --yes',
    terms: ['create and publish', 'public database', 'database hub port'],
  },
  {
    usage: 'servermon create databases --name NAME --engine postgres --data-root /data',
    terms: ['database storage', 'database data root', 'database directory'],
  },
  {
    usage: 'servermon run databases open-firewall ID --port PORT --allow CIDR --yes',
    terms: ['open port', 'repair firewall', 'allow ufw', 'database firewall'],
  },
  {
    usage:
      'servermon run databases publish ID --hostname HOST --allow CIDR --manage-firewall --yes',
    terms: ['publish database with ufw', 'manage hub firewall'],
  },
  {
    usage: 'servermon run databases gateway-port ID',
    terms: ['find port', 'get a port', 'check hub port', 'database gateway port'],
  },
  {
    usage: 'servermon run databases configure-srv ID --srv manual --yes',
    terms: ['srv', 'dns discovery', 'mongodb+srv'],
  },
  {
    usage: 'servermon get databases ID --service-file pg_service.conf --ca-file ca.crt',
    terms: ['postgres service', 'pg_service', 'portless'],
  },
  { usage: 'servermon list databases', terms: ['databases', 'db', 'postgres', 'mysql', 'mongo'] },
  {
    usage: 'servermon run fleet.nodes enable-database-hosting SLUG --yes',
    terms: ['database hosting', 'enable database hosting'],
  },
  {
    usage: 'servermon list apps',
    terms: ['app', 'apps', 'managed apps', 'list apps', 'deployed apps'],
  },
  {
    usage: 'servermon get apps SLUG',
    terms: ['get app', 'show app', 'app details', 'inspect app', 'app releases'],
  },
  {
    usage: 'servermon run apps deploy SLUG -y',
    terms: ['deploy app', 'deploy apps', 'redeploy app', 'app deploy'],
  },
  {
    usage: 'servermon run apps rollback SLUG --release RELEASE_ID -y',
    terms: ['rollback app', 'rollback apps', 'revert app', 'app rollback'],
  },
  {
    usage: 'servermon run apps delete SLUG -y',
    terms: ['delete app', 'remove app', 'app delete'],
  },
  {
    usage: 'servermon get apps.operations ID',
    terms: [
      'apps.operations',
      'app operation',
      'app operations',
      'apps operation',
      'operation status',
      'deployment status',
      'deploy status',
    ],
  },
  {
    usage: 'servermon list endpoints',
    terms: ['endpoint', 'endpoints', 'custom endpoint', 'custom endpoints', 'webhook', 'webhooks'],
  },
  {
    usage: 'servermon get endpoints SLUG',
    terms: ['get endpoint', 'show endpoint', 'endpoint details', 'inspect endpoint', 'get webhook'],
  },
  {
    usage: 'servermon create endpoints --input FILE',
    terms: ['create endpoint', 'add endpoint', 'new endpoint', 'create webhook', 'add webhook'],
  },
  {
    usage: 'servermon update endpoints --input FILE',
    terms: ['update endpoint', 'edit endpoint', 'modify endpoint', 'update webhook'],
  },
  {
    usage: 'servermon run endpoints enable SLUG',
    terms: ['enable endpoint', 'enable webhook', 'turn on endpoint'],
  },
  {
    usage: 'servermon run endpoints disable SLUG',
    terms: ['disable endpoint', 'disable webhook', 'turn off endpoint', 'pause endpoint'],
  },
  {
    usage: 'servermon run endpoints duplicate SLUG',
    terms: ['duplicate endpoint', 'copy endpoint', 'clone endpoint', 'duplicate webhook'],
  },
  {
    usage: 'servermon run endpoints logs SLUG',
    terms: ['endpoint logs', 'endpoints logs', 'webhook logs', 'execution logs'],
  },
  {
    usage: 'servermon run endpoints output SLUG --execution LOG_ID',
    terms: ['endpoint output', 'endpoints output', 'execution output', 'webhook output'],
  },
  {
    usage: 'servermon run endpoints delete SLUG -y',
    terms: ['delete endpoint', 'remove endpoint', 'delete webhook'],
  },
  {
    usage: 'servermon list python-environments',
    terms: [
      'python-environments',
      'python-env',
      'python env',
      'python envs',
      'python environments',
      'venv',
      'virtualenvs',
    ],
  },
  {
    usage: 'servermon get python-environments ID',
    terms: [
      'get python environment',
      'show python environment',
      'python env details',
      'inspect python env',
      'get venv',
    ],
  },
  {
    usage: 'servermon list crons',
    terms: ['cron', 'crons', 'crontab', 'cron jobs', 'scheduled jobs'],
  },
  {
    usage: 'servermon get crons ID',
    terms: ['get cron', 'get crons', 'show cron', 'inspect cron', 'cron details'],
  },
  {
    usage: 'servermon create crons --input FILE',
    terms: ['create cron', 'create crons', 'add cron', 'new cron', 'schedule cron'],
  },
  {
    usage: 'servermon run crons start ID -y',
    terms: ['start cron', 'start crons', 'run cron', 'trigger cron'],
  },
  {
    usage: 'servermon run crons delete ID -y',
    terms: ['delete cron', 'delete crons', 'remove cron', 'remove crons'],
  },
  {
    usage: 'servermon run crons runs ID',
    terms: ['cron runs', 'crons runs', 'cron logs', 'cron history'],
  },
  {
    usage: 'servermon update crons ID --input FILE',
    terms: ['update cron', 'update crons', 'edit cron', 'edit crons'],
  },
  { usage: 'servermon auth login', terms: ['auth login', 'login'] },
  {
    usage: 'servermon auth login --browser --server URL',
    terms: ['auth login browser', 'browser login'],
  },
  {
    usage: 'servermon auth login --device --server URL',
    terms: ['auth login device', 'device login'],
  },
  { usage: 'servermon auth status', terms: ['auth status', 'status'] },
  { usage: 'servermon auth logout', terms: ['auth logout', 'logout'] },
  { usage: 'servermon context list', terms: ['context list', 'context', 'contexts'] },
  { usage: 'servermon modules', terms: ['modules', 'resources'] },
  { usage: 'servermon terminal', terms: ['terminal', 'shell', 'ssh', 'console', 'tty'] },
  { usage: 'servermon tui', terms: ['tui', 'dashboard'] },
  { usage: 'servermon describe RESOURCE [ACTION]', terms: ['describe'] },
  {
    usage: 'servermon run system reboot -y',
    terms: ['system reboot', 'reboot', 'restart', 'host reboot', 'reboot host'],
  },
  {
    usage: 'servermon run ai-runner status',
    terms: ['ai-runner', 'ai-runner status', 'ai runner', 'ai runner status', 'runner status'],
  },
  {
    usage: 'servermon get ai-runner.settings',
    terms: ['ai-runner settings', 'ai runner settings', 'runner settings', 'settings'],
  },
  {
    usage: 'servermon update ai-runner.settings --input FILE',
    terms: [
      'update ai-runner settings',
      'update runner settings',
      'update settings',
      'set ai-runner settings',
    ],
  },
  {
    usage: 'servermon list ai-runner.profiles',
    terms: ['ai-runner profiles', 'ai runner profiles', 'profiles', 'profile', 'agent profiles'],
  },
  {
    usage: 'servermon run ai-runner.profiles lock ID --input FILE',
    terms: ['lock profile', 'unlock profile', 'lock agent profile'],
  },
  {
    usage: 'servermon run ai-runner.profiles validate --input FILE',
    terms: ['validate profile', 'check profile', 'validate invocation template'],
  },
  {
    usage: 'servermon run ai-runner.profiles validate-saved ID',
    terms: ['validate saved profile', 'validate-saved profile'],
  },
  {
    usage: 'servermon run ai-runner.profiles test ID -y',
    terms: ['test profile', 'test agent profile', 'run profile test'],
  },
  {
    usage: 'servermon list ai-runner.workspaces',
    terms: [
      'ai-runner workspaces',
      'ai runner workspaces',
      'workspaces',
      'workspace',
      'worktrees',
      'git worktrees',
    ],
  },
  {
    usage: 'servermon list ai-runner.prompt-templates',
    terms: [
      'ai-runner prompt-templates',
      'ai runner prompt templates',
      'prompt-templates',
      'prompt templates',
      'templates',
    ],
  },
  {
    usage: 'servermon list ai-runner.autoflows',
    terms: ['ai-runner autoflows', 'ai runner autoflows', 'autoflows', 'autoflow', 'auto flows'],
  },
  {
    usage: 'servermon run ai-runner.autoflows launch --input FILE -y',
    terms: ['launch autoflow', 'run autoflow', 'start new autoflow'],
  },
  {
    usage: 'servermon run ai-runner.autoflows start ID -y',
    terms: ['start autoflow', 'restart autoflow'],
  },
  {
    usage: 'servermon run ai-runner.autoflows cancel ID',
    terms: ['cancel autoflow', 'stop autoflow'],
  },
  {
    usage: 'servermon run ai-runner.autoflows wait ID [--timeout SECONDS]',
    terms: [
      'wait autoflow',
      'wait for autoflow',
      'await autoflow',
      'autoflow wait',
      'run autoflow wait',
    ],
  },
  {
    usage: 'servermon run ai-runner.attachments upload --file PATH',
    terms: [
      'ai-runner attachments',
      'ai runner attachments',
      'ai-runner attachment',
      'attachments',
      'attachment',
      'upload attachment',
      'upload attachments',
    ],
  },
  {
    usage: 'servermon run script-runner status',
    terms: [
      'script-runner status',
      'script runner status',
      'script worker status',
      'worker status',
    ],
  },
  {
    usage: 'servermon list script-runner.scripts',
    terms: ['list scripts', 'saved scripts', 'script list'],
  },
  {
    usage: 'servermon get script-runner.scripts ID',
    terms: ['get script', 'script details', 'script metadata', 'inspect script'],
  },
  {
    usage: 'servermon get script-runner.scripts ID --source',
    terms: ['script source', 'show script', 'view script', 'get scripts source'],
  },
  {
    usage: 'servermon create script-runner.scripts --input FILE',
    terms: ['create script', 'add script', 'new script'],
  },
  {
    usage: 'servermon update script-runner.scripts ID --title TITLE --folder FOLDER',
    terms: ['update script', 'rename script', 'move script', 'script metadata'],
  },
  {
    usage: 'servermon update script-runner.scripts ID --input FILE',
    terms: ['edit script', 'update script source', 'replace script'],
  },
  {
    usage: 'servermon run script-runner.scripts start SCRIPTID -y',
    terms: ['start script', 'run script'],
  },
  {
    usage: 'servermon run script-runner.scripts delete ID -y',
    terms: ['delete script', 'remove script'],
  },
  {
    usage: 'servermon list script-runner.runs',
    terms: ['script runs', 'list script runs', 'run history'],
  },
  {
    usage: 'servermon get script-runner.runs ID',
    terms: [
      'get script run',
      'script run',
      'script run status',
      'script run detail',
      'show script run',
    ],
  },
  {
    usage: 'servermon run script-runner.runs output ID',
    terms: ['script output', 'script logs', 'run output'],
  },
  {
    usage: 'servermon run script-runner.runs stop ID',
    terms: ['stop script', 'stop run', 'cancel script'],
  },
  {
    usage: 'servermon run script-runner.runs rerun RERUNOF -y',
    terms: ['rerun script', 'retry script', 'rerun'],
  },
  {
    usage: 'servermon run script-runner.scripts schedule ID',
    terms: ['script schedule', 'show script schedule', 'get script schedule'],
  },
  {
    usage: 'servermon update script-runner.schedules ID --input FILE',
    terms: ['update script schedule', 'set script schedule', 'schedule script'],
  },
  {
    usage: 'servermon run script-runner.schedules delete ID -y',
    terms: ['delete script schedule', 'remove script schedule', 'unschedule script'],
  },
  { usage: 'servermon update-self [--check]', terms: ['update-self', 'self-update', 'upgrade'] },
  {
    usage: 'servermon updates status [TARGET]',
    terms: ['updates status', 'update status', 'updates'],
  },
  { usage: 'servermon updates start TARGET -y', terms: ['updates start', 'update start'] },
  { usage: 'servermon updates history [TARGET]', terms: ['updates history', 'update history'] },
  { usage: 'servermon updates show RUN_ID', terms: ['updates show', 'update show'] },
  { usage: 'servermon updates wait RUN_ID', terms: ['updates wait', 'update wait'] },
  { usage: 'servermon updates logs RUN_ID', terms: ['updates logs', 'update logs'] },
  {
    usage: 'servermon updates schedule show [TARGET]',
    terms: ['updates schedule show', 'update schedule show', 'updates schedule', 'schedule show'],
  },
  {
    usage: 'servermon updates schedule set TARGET --time HH:mm --timezone ZONE -y',
    terms: ['updates schedule set', 'update schedule set', 'schedule set'],
  },
  {
    usage: 'servermon updates schedule disable TARGET -y',
    terms: ['updates schedule disable', 'update schedule disable', 'schedule disable'],
  },
];

function actionUsage(
  resource: (typeof resources)[number],
  action: (typeof resources)[number]['actions'][number]
) {
  if ('usage' in action && typeof action.usage === 'string') {
    return action.usage;
  }
  const direct = ['list', 'get', 'create', 'update'].includes(action.name);
  const usage = direct
    ? 'servermon ' + action.name + ' ' + resource.name
    : 'servermon run ' + resource.name + ' ' + action.name;
  const id = 'idField' in action ? ' ' + String(action.idField).toUpperCase() : '';
  const needsInput =
    ['create', 'update'].includes(action.name) ||
    (action.key.startsWith('ai.') &&
      ['validate', 'detect-git', 'bulk-update', 'launch', 'preview', 'import'].includes(
        action.name
      )) ||
    action.key === 'ai.runs.start';
  const input = needsInput ? ' --input FILE' : '';
  const execution = action.key === 'endpoints.output' ? ' --execution LOG_ID' : '';
  const attachment = action.key === 'ai.attachments.upload' ? ' --file PATH' : '';
  const requiresConfirmation =
    ('confirmation' in action && action.confirmation === true) ||
    [
      'system.reboot',
      'apps.deploy',
      'apps.rollback',
      'apps.delete',
      'endpoints.delete',
      'scripts.start',
      'scripts.delete',
      'runs.rerun',
      'schedules.delete',
    ].includes(action.key);
  const confirm = requiresConfirmation ? ' -y' : '';
  return usage + id + input + execution + attachment + confirm;
}

export function getCliActionSuggestions(action: string, resourceName?: string) {
  const candidates = resources.flatMap((resource) =>
    resourceName && resource.name !== resourceName
      ? []
      : resource.actions.map((descriptor) => ({
          item: actionUsage(resource, descriptor),
          terms: [descriptor.name, resource.name + ' ' + descriptor.name],
        }))
  );
  if (!resourceName || resourceName === 'ai-runner.autoflows') {
    candidates.push({
      item: 'servermon run ai-runner.autoflows wait ID [--timeout SECONDS]',
      terms: ['wait', 'ai-runner.autoflows wait'],
    });
  }
  return rankFuzzyMatches(action, candidates, {
    limit: 3,
    minScore: 0.5,
    tieBreak: (a, b) => a.localeCompare(b),
  }).map((match) => match.item);
}

function resourceUsageForCommand(
  entry: (typeof resources)[number],
  command?: string,
  extraTokens: string[] = []
) {
  if (command === 'describe') return 'servermon describe ' + entry.name;
  if (command && ['list', 'get', 'create', 'update'].includes(command)) {
    const matched = entry.actions.find((action) => action.name === command);
    if (matched) return actionUsage(entry, matched);
  }
  if (command === 'run' && extraTokens.length > 0) {
    const targetAction = extraTokens[0].toLowerCase();
    const matched =
      entry.actions.find((action) => action.name === targetAction) ??
      rankFuzzyMatches(
        targetAction,
        entry.actions.map((action) => ({ item: action, terms: [action.name] })),
        { limit: 1, minScore: 0.55 }
      )[0]?.item;
    if (matched) return actionUsage(entry, matched);
  }
  const preferred = entry.actions.find((action) => action.name === 'list') ?? entry.actions[0];
  return preferred ? actionUsage(entry, preferred) : 'servermon describe ' + entry.name;
}

export function getCliResourceSuggestions(
  resource: string,
  command?: string,
  extraTokens: string[] = []
) {
  const scored: Array<{ usage: string; score: number }> = [];

  // 1. If a command prefix was supplied (e.g. `update start`), check full static commands first
  //    so `servermon update start` suggests `servermon updates start TARGET -y`.
  if (command) {
    const phrase = [command, resource, ...extraTokens].filter(Boolean).join(' ');
    for (const cmd of CLI_STATIC_COMMANDS) {
      let best = 0;
      for (const term of cmd.terms) {
        best = Math.max(best, fuzzyScore(phrase, term));
      }
      if (best >= 0.58) {
        scored.push({ usage: cmd.usage, score: best + 0.05 });
      }
    }
  }

  // 2. Fuzzy-match against all known resources.
  for (const entry of resources) {
    const score = fuzzyScore(resource, entry.name);
    if (score >= 0.48) {
      scored.push({ usage: resourceUsageForCommand(entry, command, extraTokens), score });
    }
  }

  // 3. If the unknown resource token looks like an action name (e.g. `start`, `deploy`, `reboot`),
  //    surface matching resource actions too.
  for (const entry of resources) {
    for (const action of entry.actions) {
      const score = fuzzyScore(resource, action.name);
      if (score >= 0.6) {
        scored.push({ usage: actionUsage(entry, action), score: score * 0.92 });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score || a.usage.localeCompare(b.usage));
  const unique: string[] = [];
  for (const entry of scored) {
    if (!unique.includes(entry.usage)) {
      unique.push(entry.usage);
      if (unique.length === 3) break;
    }
  }
  return unique;
}

export function getCliCommandSuggestions(tokens: readonly string[]) {
  const clean = tokens.filter(Boolean);
  if (!clean.length) return [];
  const phrase = clean.join(' ');
  const first = clean[0];
  const firstTwo = clean.length > 2 ? clean.slice(0, 2).join(' ') : null;

  const scored: Array<{ usage: string; score: number }> = [];

  for (const cmd of CLI_STATIC_COMMANDS) {
    let best = 0;
    for (const term of cmd.terms) {
      best = Math.max(best, fuzzyScore(phrase, term), fuzzyScore(first, term));
    }
    if (clean.length > 1 && cmd.terms.includes(phrase)) best += 0.05;
    if (firstTwo && cmd.terms.includes(firstTwo)) best = Math.max(best, 1.05);
    if (best >= 0.5) {
      scored.push({ usage: cmd.usage, score: best });
    }
  }

  for (const entry of resources) {
    const resScore = fuzzyScore(first, entry.name);
    if (resScore >= 0.55) {
      scored.push({ usage: resourceUsageForCommand(entry), score: resScore * 0.92 });
    }
    for (const action of entry.actions) {
      const actScore = Math.max(
        fuzzyScore(first, action.name),
        fuzzyScore(phrase, entry.name + ' ' + action.name)
      );
      if (actScore >= 0.55) {
        scored.push({ usage: actionUsage(entry, action), score: actScore });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score || a.usage.localeCompare(b.usage));
  const unique: string[] = [];
  for (const entry of scored) {
    if (!unique.includes(entry.usage)) {
      unique.push(entry.usage);
      if (unique.length === 3) break;
    }
  }
  return unique;
}

export function getCliCapabilities(access: CliAccess) {
  return {
    permissions: cliPermissionContract,
    resources: resources.flatMap(({ name, description, actions }) => {
      const allowed = actions
        .filter((action) => canUseCliScope(access, action.scope))
        .map((action) => ({
          name: action.name,
          description: action.description,
          method: 'POST',
          scope: action.scope,
          ...('filters' in action && { filters: action.filters }),
          ...('idField' in action && { idField: action.idField }),
          ...('confirmation' in action && { confirmation: action.confirmation }),
          ...('usage' in action && { usage: action.usage }),
          ...('inputLimit' in action && { inputLimit: action.inputLimit }),
          inputSchema: z.toJSONSchema(action.schema, { io: 'input' }),
        }));
      return allowed.length ? [{ name, description, actions: allowed }] : [];
    }),
  };
}

const errorStatuses = {
  INVALID_INPUT: [400, 2],
  INPUT_TOO_LARGE: [413, 2],
  RESOURCE_UNKNOWN: [404, 2],
  ACTION_UNKNOWN: [404, 2],
  INVALID_TOKEN: [401, 3],
  INSUFFICIENT_SCOPE: [403, 4],
  RECORD_NOT_FOUND: [404, 5],
  CONFLICT: [409, 6],
  UPDATE_UNAVAILABLE: [409, 6],
  UPDATE_FAILED: [409, 6],
  UPDATE_OUTCOME_UNKNOWN: [503, 9],
  UPDATE_WAIT_TIMEOUT: [503, 9],
  CHECKSUM_MISMATCH: [502, 8],
  CLI_DISABLED: [404, 8],
  INCOMPATIBLE_VERSION: [426, 8],
  TRANSPORT_ERROR: [503, 9],
  INTERNAL_ERROR: [500, 9],
} as const;

export type CliErrorCode = keyof typeof errorStatuses;

export class CliError extends Error {
  constructor(
    readonly code: CliErrorCode,
    message: string,
    readonly fields?: readonly string[],
    readonly requestId?: string
  ) {
    super(message);
  }

  get status() {
    return errorStatuses[this.code][0];
  }

  get exitCode() {
    return errorStatuses[this.code][1];
  }
}

export const cliMetaSchema = z.object({
  apiVersion: z.literal(CLI_API_VERSION),
  requestId: z.string(),
  nextCursor: z.string().nullable().optional(),
});
export const cliEnvelopeSchema = z.discriminatedUnion('success', [
  z.object({ success: z.literal(true), data: z.json(), meta: cliMetaSchema }),
  z.object({
    success: z.literal(false),
    error: z.object({
      code: z.enum(Object.keys(errorStatuses) as CliErrorCode[]),
      message: z.string(),
      fields: z.array(z.string()).optional(),
    }),
    meta: cliMetaSchema,
  }),
]);

export function parseCliInput<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const fields = result.error.issues.flatMap((issue) =>
      issue.code === 'unrecognized_keys' ? issue.keys : [issue.path.join('.') || 'input']
    );
    throw new CliError('INVALID_INPUT', 'Input does not match the action schema.', fields);
  }
  return result.data;
}
