import { z } from 'zod';
import { NODE_STATUSES } from '../fleet/enums';
import {
  MAX_SCRIPT_FOLDER_LENGTH,
  RUN_STATUSES,
  SCRIPT_LANGUAGES,
} from '../../modules/script-runner/types';
import type { CliPermission } from './token-settings';

export const CLI_API_VERSION = 1;
export const CLI_API_PATH = '/api/cli/v1';
export const CLI_INPUT_LIMIT = 16 * 1024;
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
const scriptPage = {
  limit: z.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(1024).optional(),
};
const runnerId = z.uuid().transform((id) => id.toLowerCase());
export const savedScriptListInput = z.strictObject({
  ...scriptPage,
  language: z.enum(SCRIPT_LANGUAGES).optional(),
});
export const scriptRunListInput = z.strictObject({
  ...scriptPage,
  status: z.enum(RUN_STATUSES).optional(),
  scriptId: runnerId.optional(),
});
const scriptItemInput = z.strictObject({ id: runnerId });
export const scriptMetadataUpdateInput = z
  .strictObject({
    id: runnerId,
    title: z.string().trim().min(1).max(80).optional(),
    folder: z.string().trim().max(MAX_SCRIPT_FOLDER_LENGTH).optional(),
  })
  .refine(
    ({ title, folder }) => title !== undefined || folder !== undefined,
    'Provide a title or folder.'
  );

export type CliScope = CliPermission | 'script-runner:read';
type CliAccess = { permissions: readonly CliPermission[]; scriptRunnerRead: boolean };

export function canUseCliScope(access: CliAccess, scope: CliScope) {
  if (scope === 'script-runner:read') {
    return access.permissions.includes('read') && access.scriptRunnerRead;
  }
  return access.permissions.includes(scope);
}

const resources = [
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
    ],
  },
  {
    name: 'script-runner',
    description: 'Script Runner worker status',
    actions: [
      {
        name: 'status',
        key: 'scripts.status',
        scope: 'script-runner:read',
        description: 'Read Script Runner worker availability and runtimes',
        schema: healthInput,
      },
    ],
  },
  {
    name: 'script-runner.scripts',
    description: 'Saved Script Runner metadata',
    actions: [
      {
        name: 'list',
        key: 'scripts.list',
        scope: 'script-runner:read',
        description: 'List saved scripts in title order',
        schema: savedScriptListInput,
        filters: ['language'],
      },
      {
        name: 'get',
        key: 'scripts.get',
        scope: 'script-runner:read',
        description: 'Read saved script metadata by ID',
        schema: scriptItemInput,
        idField: 'id',
      },
      {
        name: 'schedule',
        key: 'scripts.schedule',
        scope: 'script-runner:read',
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
    ],
  },
  {
    name: 'script-runner.runs',
    description: 'Script Runner status and run history',
    actions: [
      {
        name: 'list',
        key: 'runs.list',
        scope: 'script-runner:read',
        description: 'List script runs from newest to oldest',
        schema: scriptRunListInput,
        filters: ['status', 'scriptId'],
      },
      {
        name: 'get',
        key: 'runs.get',
        scope: 'script-runner:read',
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
    ],
  },
] as const;

export function findCliAction(resource: string, action: string) {
  const entry = resources.find((candidate) => candidate.name === resource);
  if (!entry) throw new CliError('RESOURCE_UNKNOWN', 'Unknown resource. Run servermon modules.');
  const descriptor = entry.actions.find((candidate) => candidate.name === action);
  if (!descriptor) {
    throw new CliError('ACTION_UNKNOWN', 'Unknown action. Run servermon describe RESOURCE.');
  }
  return descriptor;
}

export function getCliCapabilities(access: CliAccess) {
  return {
    resources: resources.flatMap(({ name, description, actions }) => {
      const allowed = actions
        .filter((action) => canUseCliScope(access, action.scope))
        .map((action) => ({
          name: action.name,
          description: action.description,
          method: 'POST',
          scope: action.scope,
          ...('filters' in action && { filters: action.filters }),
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
