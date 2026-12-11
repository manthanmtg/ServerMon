import { z } from 'zod';
import * as ai from '../ai-runner/schemas';
import { MAX_PROMPT_ATTACHMENTS } from '../ai-runner/limits';

const id = z.string().regex(/^[\da-f]{24}$/i);
const path = z.string().trim().min(1).max(2000);
const empty = z.strictObject({});
const item = z.strictObject({ id });
const confirmedItem = item.extend({ confirm: z.literal(true) });
const deleteLinked = confirmedItem.extend({ force: z.boolean().optional() });
const limit = z.number().int().min(1).max(100).default(50);
const cursor = z.string().min(1).max(512).optional();
const status = z.enum([
  'queued',
  'running',
  'retrying',
  'skipped',
  'completed',
  'failed',
  'timeout',
  'killed',
]);
const trigger = z.enum(['manual', 'schedule', 'autoflow']);
const requestKey = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{1,128}$/)
  .optional();
const largeInput = 32 * 1024 * 1024;

const runStart = ai.runExecuteFields
  .omit({ scheduleId: true, triggeredBy: true, autoflowId: true, autoflowItemId: true })
  .extend({
    promptId: id.optional(),
    agentProfileId: id,
    workspaceId: id.optional(),
    type: z.enum(['inline', 'file-reference']).optional(),
    workingDirectory: path.optional(),
    confirm: z.literal(true),
    idempotencyKey: requestKey,
  })
  .strict()
  .superRefine((value, ctx) => {
    ai.validateAttachmentTotal(value.attachments, ctx);
    if (!value.promptId && !value.content) {
      ctx.addIssue({
        code: 'custom',
        path: ['content'],
        message: 'Supply a prompt ID or content.',
      });
    }
    if (!value.workspaceId && !value.workingDirectory) {
      ctx.addIssue({
        code: 'custom',
        path: ['workingDirectory'],
        message: 'Supply a workspace ID or working directory.',
      });
    }
  });

const runList = z.strictObject({
  status: status.optional(),
  triggeredBy: trigger.optional(),
  agentProfileId: id.optional(),
  workingDirectory: path.optional(),
  search: z.string().trim().min(1).max(120).optional(),
  limit,
  cursor,
});
const runOutput = item.extend({
  stream: z.enum(['combined', 'stdout', 'stderr']).default('combined'),
  cursor,
});

const profileCreate = ai.profileCreateSchema.strict();
const scheduleCreate = ai.scheduleCreateSchema.strict();
const workspaceCreate = ai.workspaceCreateSchema.strict();
const templateCreate = ai.promptTemplateCreateSchema.strict();
const autoflowCreate = ai.autoflowCreateSchema.strict();
const importBundle = ai.importBundleSchema.strict();

export const aiRunnerResources = [
  {
    name: 'ai-runner',
    description: 'AI Runner status and configuration',
    actions: [
      {
        name: 'status',
        key: 'ai.status',
        scope: 'read',
        schema: empty,
        description: 'Read queue counts and effective concurrency',
      },
    ],
  },
  {
    name: 'ai-runner.runs',
    description: 'AI Runner queue and run history',
    actions: [
      {
        name: 'list',
        key: 'ai.runs.list',
        scope: 'read',
        schema: runList,
        description: 'List run metadata with filters',
        filters: ['status', 'triggeredBy', 'agentProfileId', 'workingDirectory', 'search'],
      },
      {
        name: 'get',
        key: 'ai.runs.get',
        scope: 'read',
        schema: item,
        description: 'Read one run status and metadata',
        idField: 'id',
      },
      {
        name: 'active',
        key: 'ai.runs.active',
        scope: 'read',
        schema: empty,
        description: 'List queued, running, and retrying runs',
      },
      {
        name: 'start',
        key: 'ai.runs.start',
        scope: 'execute',
        schema: runStart,
        description: 'Queue a saved prompt or inline task',
        confirmation: true,
        inputLimit: largeInput,
      },
      {
        name: 'output',
        key: 'ai.runs.output',
        scope: 'execute',
        schema: runOutput,
        description: 'Read a page of captured run output',
        idField: 'id',
      },
      {
        name: 'cancel',
        key: 'ai.runs.cancel',
        scope: 'execute',
        schema: item,
        description: 'Request cancellation of a queued or running task',
        idField: 'id',
      },
    ],
  },
  {
    name: 'ai-runner.profiles',
    description: 'AI Runner agent profiles',
    actions: [
      {
        name: 'list',
        key: 'ai.profiles.list',
        scope: 'read',
        schema: empty,
        description: 'List agent profiles without environment values',
      },
      {
        name: 'get',
        key: 'ai.profiles.get',
        scope: 'read',
        schema: item,
        description: 'Read agent profile metadata',
        idField: 'id',
      },
      {
        name: 'details',
        key: 'ai.profiles.details',
        scope: 'execute',
        schema: item,
        description: 'Read complete profile configuration including its environment',
        idField: 'id',
      },
      {
        name: 'create',
        key: 'ai.profiles.create',
        scope: 'write',
        schema: profileCreate,
        description: 'Create an agent profile',
        inputLimit: largeInput,
      },
      {
        name: 'update',
        key: 'ai.profiles.update',
        scope: 'write',
        schema: ai.profileUpdateSchema.strict().extend({ id }),
        description: 'Update an agent profile',
        idField: 'id',
        inputLimit: largeInput,
      },
      {
        name: 'lock',
        key: 'ai.profiles.lock',
        scope: 'write',
        schema: ai.profileLockSchema.safeExtend({ id }).strict(),
        description: 'Lock or unlock a profile',
        idField: 'id',
      },
      {
        name: 'delete',
        key: 'ai.profiles.delete',
        scope: 'write',
        schema: deleteLinked,
        description: 'Delete a profile, optionally removing linked schedules',
        idField: 'id',
        confirmation: true,
      },
      {
        name: 'validate',
        key: 'ai.profiles.validate',
        scope: 'read',
        schema: ai.profileValidateSchema.strict(),
        description: 'Validate invocation template configuration',
      },
      {
        name: 'validate-saved',
        key: 'ai.profiles.validate-saved',
        scope: 'read',
        schema: item,
        description: 'Validate a saved profile',
        idField: 'id',
      },
      {
        name: 'test',
        key: 'ai.profiles.test',
        scope: 'execute',
        schema: confirmedItem,
        description: 'Queue a profile test run',
        idField: 'id',
        confirmation: true,
      },
    ],
  },
  {
    name: 'ai-runner.prompts',
    description: 'Saved AI Runner prompts',
    actions: [
      {
        name: 'list',
        key: 'ai.prompts.list',
        scope: 'read',
        schema: empty,
        description: 'List saved prompts and attachment metadata',
      },
      {
        name: 'get',
        key: 'ai.prompts.get',
        scope: 'read',
        schema: item,
        description: 'Read a saved prompt including its attachments',
        idField: 'id',
      },
      {
        name: 'create',
        key: 'ai.prompts.create',
        scope: 'write',
        schema: ai.promptCreateSchema.strict(),
        description: 'Create a saved prompt',
        inputLimit: largeInput,
      },
      {
        name: 'update',
        key: 'ai.prompts.update',
        scope: 'write',
        schema: ai.promptUpdateSchema.safeExtend({ id }).strict(),
        description: 'Update a saved prompt',
        idField: 'id',
        inputLimit: largeInput,
      },
      {
        name: 'delete',
        key: 'ai.prompts.delete',
        scope: 'write',
        schema: deleteLinked,
        description: 'Delete a saved prompt, optionally removing linked schedules',
        idField: 'id',
        confirmation: true,
      },
    ],
  },
  {
    name: 'ai-runner.prompt-templates',
    description: 'Reusable AI Runner prompt templates',
    actions: [
      {
        name: 'list',
        key: 'ai.prompt-templates.list',
        scope: 'read',
        schema: empty,
        description: 'List prompt templates',
      },
      {
        name: 'get',
        key: 'ai.prompt-templates.get',
        scope: 'read',
        schema: item,
        description: 'Read a prompt template',
        idField: 'id',
      },
      {
        name: 'create',
        key: 'ai.prompt-templates.create',
        scope: 'write',
        schema: templateCreate,
        description: 'Create a prompt template',
        inputLimit: largeInput,
      },
      {
        name: 'update',
        key: 'ai.prompt-templates.update',
        scope: 'write',
        schema: ai.promptTemplateUpdateSchema.strict().extend({ id }),
        description: 'Update a prompt template',
        idField: 'id',
        inputLimit: largeInput,
      },
      {
        name: 'delete',
        key: 'ai.prompt-templates.delete',
        scope: 'write',
        schema: confirmedItem,
        description: 'Delete a prompt template',
        idField: 'id',
        confirmation: true,
      },
    ],
  },
  {
    name: 'ai-runner.workspaces',
    description: 'AI Runner workspaces and directory discovery',
    actions: [
      {
        name: 'list',
        key: 'ai.workspaces.list',
        scope: 'read',
        schema: empty,
        description: 'List workspaces',
      },
      {
        name: 'get',
        key: 'ai.workspaces.get',
        scope: 'read',
        schema: item,
        description: 'Read a workspace',
        idField: 'id',
      },
      {
        name: 'directories',
        key: 'ai.workspaces.directories',
        scope: 'read',
        schema: empty,
        description: 'Discover known working directories',
      },
      {
        name: 'detect-git',
        key: 'ai.workspaces.detect-git',
        scope: 'read',
        schema: z.strictObject({ path }),
        description: 'Check whether a directory is a Git workspace',
      },
      {
        name: 'create',
        key: 'ai.workspaces.create',
        scope: 'write',
        schema: workspaceCreate,
        description: 'Create a workspace',
      },
      {
        name: 'update',
        key: 'ai.workspaces.update',
        scope: 'write',
        schema: ai.workspaceUpdateSchema.strict().extend({ id }),
        description: 'Update a workspace',
        idField: 'id',
      },
      {
        name: 'delete',
        key: 'ai.workspaces.delete',
        scope: 'write',
        schema: deleteLinked,
        description: 'Delete a workspace, optionally removing linked schedules',
        idField: 'id',
        confirmation: true,
      },
    ],
  },
  {
    name: 'ai-runner.schedules',
    description: 'AI Runner recurring schedules',
    actions: [
      {
        name: 'list',
        key: 'ai.schedules.list',
        scope: 'read',
        schema: z.strictObject({
          promptId: id.optional(),
          agentProfileId: id.optional(),
          workspaceId: id.optional(),
        }),
        description: 'List schedules',
        filters: ['promptId', 'agentProfileId', 'workspaceId'],
      },
      {
        name: 'get',
        key: 'ai.schedules.get',
        scope: 'read',
        schema: item,
        description: 'Read a schedule',
        idField: 'id',
      },
      {
        name: 'create',
        key: 'ai.schedules.create',
        scope: 'write',
        schema: scheduleCreate,
        description: 'Create a schedule',
      },
      {
        name: 'update',
        key: 'ai.schedules.update',
        scope: 'write',
        schema: ai.scheduleUpdateSchema.strict().extend({ id }),
        description: 'Update a schedule',
        idField: 'id',
      },
      {
        name: 'bulk-update',
        key: 'ai.schedules.bulk-update',
        scope: 'write',
        schema: ai.scheduleBulkUpdateSchema.strict(),
        description: 'Update schedules in one request',
        inputLimit: largeInput,
      },
      {
        name: 'enable',
        key: 'ai.schedules.enable',
        scope: 'write',
        schema: item,
        description: 'Enable a schedule',
        idField: 'id',
      },
      {
        name: 'disable',
        key: 'ai.schedules.disable',
        scope: 'write',
        schema: item,
        description: 'Disable a schedule',
        idField: 'id',
      },
      {
        name: 'toggle',
        key: 'ai.schedules.toggle',
        scope: 'write',
        schema: item,
        description: 'Toggle a schedule',
        idField: 'id',
      },
      {
        name: 'delete',
        key: 'ai.schedules.delete',
        scope: 'write',
        schema: confirmedItem,
        description: 'Delete a schedule',
        idField: 'id',
        confirmation: true,
      },
      {
        name: 'run-now',
        key: 'ai.schedules.run-now',
        scope: 'execute',
        schema: confirmedItem.extend({ idempotencyKey: requestKey }),
        description: 'Queue a manual run using the schedule configuration',
        idField: 'id',
        confirmation: true,
      },
    ],
  },
  {
    name: 'ai-runner.autoflows',
    description: 'AI Runner multi-step AutoFlows',
    actions: [
      {
        name: 'list',
        key: 'ai.autoflows.list',
        scope: 'read',
        schema: empty,
        description: 'List recent AutoFlows',
      },
      {
        name: 'get',
        key: 'ai.autoflows.get',
        scope: 'read',
        schema: item,
        description: 'Read an AutoFlow and its step statuses',
        idField: 'id',
      },
      {
        name: 'create',
        key: 'ai.autoflows.create',
        scope: 'write',
        schema: autoflowCreate.omit({ startImmediately: true }),
        description: 'Save a draft AutoFlow',
        inputLimit: largeInput,
      },
      {
        name: 'update',
        key: 'ai.autoflows.update',
        scope: 'write',
        schema: ai.autoflowUpdateSchema.strict().extend({ id }),
        description: 'Update an AutoFlow draft or completed flow',
        idField: 'id',
        inputLimit: largeInput,
      },
      {
        name: 'launch',
        key: 'ai.autoflows.launch',
        scope: 'execute',
        schema: autoflowCreate
          .omit({ startImmediately: true })
          .extend({ confirm: z.literal(true) }),
        description: 'Create and immediately start an AutoFlow',
        confirmation: true,
        inputLimit: largeInput,
      },
      {
        name: 'start',
        key: 'ai.autoflows.start',
        scope: 'execute',
        schema: confirmedItem,
        description: 'Start or restart an existing AutoFlow',
        idField: 'id',
        confirmation: true,
      },
      {
        name: 'cancel',
        key: 'ai.autoflows.cancel',
        scope: 'execute',
        schema: item,
        description: 'Cancel an active AutoFlow and its runs',
        idField: 'id',
      },
    ],
  },
  {
    name: 'ai-runner.settings',
    description: 'AI Runner global configuration',
    actions: [
      {
        name: 'get',
        key: 'ai.settings.get',
        scope: 'read',
        schema: empty,
        description: 'Read effective runner settings',
      },
      {
        name: 'update',
        key: 'ai.settings.update',
        scope: 'write',
        schema: ai.settingsUpdateSchema.strict(),
        description: 'Update runner settings',
      },
    ],
  },
  {
    name: 'ai-runner.logs',
    description: 'AI Runner supervisor and worker logs',
    actions: [
      {
        name: 'list',
        key: 'ai.logs.list',
        scope: 'execute',
        schema: z.strictObject({ limit }),
        description: 'Read recent runner log entries',
      },
      {
        name: 'output',
        key: 'ai.logs.output',
        scope: 'execute',
        schema: z.strictObject({ cursor }),
        description: 'Read a page of runner logs',
      },
    ],
  },
  {
    name: 'ai-runner.attachments',
    description: 'Temporary AI Runner prompt attachments',
    actions: [
      {
        name: 'upload',
        key: 'ai.attachments.upload',
        scope: 'write',
        schema: z.strictObject({
          files: z
            .array(ai.promptAttachmentSchema.extend({ data: z.base64() }))
            .min(1)
            .max(MAX_PROMPT_ATTACHMENTS),
        }),
        description: 'Upload base64 files and return server attachment references',
        inputLimit: largeInput,
      },
    ],
  },
  {
    name: 'ai-runner.bundle',
    description: 'Portable AI Runner configuration bundles',
    actions: [
      {
        name: 'export',
        key: 'ai.bundle.export',
        scope: 'execute',
        schema: z.strictObject({ resources: z.array(ai.portableResourceSchema).min(1).optional() }),
        description: 'Export configuration including profile environment values',
      },
      {
        name: 'preview',
        key: 'ai.bundle.preview',
        scope: 'read',
        schema: importBundle.omit({ decisions: true }),
        description: 'Preview import conflicts and missing references',
        inputLimit: largeInput,
      },
      {
        name: 'import',
        key: 'ai.bundle.import',
        scope: 'write',
        schema: importBundle.extend({ confirm: z.literal(true) }),
        description: 'Apply a portable bundle with explicit conflict decisions',
        confirmation: true,
        inputLimit: largeInput,
      },
    ],
  },
] as const;

export type AiRunnerCliAction = (typeof aiRunnerResources)[number]['actions'][number];
