import { createReadStream } from 'node:fs';
import { basename } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import {
  MAX_PROMPT_ATTACHMENT_BYTES,
  MAX_PROMPT_ATTACHMENTS,
  MAX_PROMPT_ATTACHMENTS_TOTAL_BYTES,
} from '../lib/ai-runner/limits';
import { templateFields } from '../modules/ai-runner/promptTemplate';
import { CliError, findCliAction, parseCliInput } from '../lib/cli/contract';
import { buildCliInput, checkOptions, readCliBytes, type CliArgs } from './arguments';
import { cliRequest, type CliCatalog } from './client';
import { resolveCredentials } from './contexts';
import { escapeMultilineText, escapeText, formatBytes, renderResult } from './terminal';

const runResource = 'ai-runner.runs';
const profilesResource = 'ai-runner.profiles';
const flowResource = 'ai-runner.autoflows';
const logsResource = 'ai-runner.logs';
const attachmentsResource = 'ai-runner.attachments';
const bundleResource = 'ai-runner.bundle';
const settingsResource = 'ai-runner.settings';
const workspacesResource = 'ai-runner.workspaces';
const promptTemplatesResource = 'ai-runner.prompt-templates';
const inputRequiredActions = new Set([
  'create',
  'update',
  'lock',
  'validate',
  'detect-git',
  'bulk-update',
  'launch',
  'preview',
  'import',
]);
const bundleResourceLabels: Record<string, string> = {
  settings: 'Settings',
  profiles: 'Profiles',
  workspaces: 'Workspaces',
  prompts: 'Prompts',
  promptTemplates: 'Prompt Templates',
  schedules: 'Schedules',
};
const directoriesSchema = z.object({ directories: z.array(z.string()) });
const workspaceItemSchema = z
  .object({
    _id: z.string(),
    name: z.string(),
    path: z.string(),
    blocking: z.boolean(),
    temporaryCopyEnabled: z.boolean().optional(),
    isGitRepo: z.boolean(),
    gitWorktreesEnabled: z.boolean(),
    gitWorktreeBaseDir: z.string().nullable().optional(),
    enabled: z.boolean(),
    notes: z.string().nullable().optional(),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
  })
  .loose();
const promptTemplateItemSchema = z
  .object({
    _id: z.string(),
    name: z.string(),
    content: z.string(),
    description: z.string().nullable().optional(),
    tags: z.array(z.string()).default([]),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
  })
  .loose();
const workspaceDetectGitSchema = z.object({ isGitRepo: z.boolean() }).loose();
const autoflowStatusLabels: Record<string, string> = {
  draft: 'Draft',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  canceled: 'Canceled',
};
const autoflowItemStatusLabels: Record<string, string> = {
  pending: 'Pending',
  queued: 'Queued',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  skipped: 'Skipped',
  canceled: 'Canceled',
};
const autoflowModeLabels: Record<string, string> = {
  sequential: 'Sequential',
  parallel: 'Parallel',
};
const autoflowItemSchema = z
  .object({
    name: z.string(),
    status: z.string(),
    timeout: z.number(),
    runId: z.string().nullable().optional(),
    lastError: z.string().nullable().optional(),
  })
  .loose();
const autoflowSchema = z
  .object({
    _id: z.string(),
    name: z.string(),
    description: z.string().nullable().optional(),
    mode: z.string(),
    status: z.string(),
    continueOnFailure: z.boolean(),
    items: z.array(autoflowItemSchema).default([]),
    startedAt: z.string().nullable().optional(),
    finishedAt: z.string().nullable().optional(),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
    timedOut: z.boolean().optional(),
  })
  .loose();
const deletedResourceSchema = z.object({ id: z.string(), deleted: z.boolean() }).loose();
const uploadedAttachmentSchema = z
  .object({
    name: z.string(),
    size: z.number(),
    contentType: z.string().nullable().optional(),
    path: z.string(),
  })
  .loose();
const uploadedAttachmentsSchema = z
  .object({
    attachments: z.array(uploadedAttachmentSchema),
  })
  .loose();
const agentTypeLabels: Record<string, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  aider: 'Aider',
  'gemini-cli': 'Gemini CLI',
  custom: 'Custom',
};
const profileBaseSchema = z
  .object({
    _id: z.string(),
    name: z.string(),
    slug: z.string(),
    agentType: z.string(),
    defaultTimeout: z.number(),
    maxTimeout: z.number(),
    shell: z.string(),
    requiresTTY: z.boolean(),
    runAsUser: z.string().nullable().optional(),
    runAsUserAuthMode: z.string().nullable().optional(),
    enabled: z.boolean(),
    locked: z.boolean(),
    lockedAt: z.string().nullable().optional(),
    lockedUntil: z.string().nullable().optional(),
    icon: z.string().nullable().optional(),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
  })
  .loose();
const profileSummarySchema = profileBaseSchema
  .extend({
    environmentKeys: z.array(z.string()).default([]),
  })
  .loose();
const profileDetailsSchema = profileBaseSchema
  .extend({
    invocationTemplate: z.string(),
    env: z.record(z.string(), z.string()).default({}),
  })
  .loose();
const profileValidationSchema = z
  .object({
    valid: z.boolean(),
    errors: z.array(z.string()).default([]),
    warnings: z.array(z.string()).default([]),
    previewCommand: z.string().optional(),
  })
  .loose();

function formatProfileStatus(profile: { enabled: boolean; locked: boolean }): string {
  const base = profile.enabled ? 'Enabled' : 'Disabled';
  return profile.locked ? `${base} (Locked)` : base;
}

function formatProfileFields(
  profile: z.infer<typeof profileBaseSchema>,
  envKeys: string[]
): Record<string, string> {
  return {
    id: profile._id,
    name: profile.name,
    slug: profile.slug,
    agent: agentTypeLabels[profile.agentType] ?? profile.agentType,
    status: formatProfileStatus(profile),
    locked: profile.locked ? 'Yes' : 'No',
    ...(profile.lockedAt ? { lockedAt: profile.lockedAt } : {}),
    ...(profile.lockedUntil ? { lockedUntil: profile.lockedUntil } : {}),
    defaultTimeout: `${profile.defaultTimeout}m`,
    maxTimeout: `${profile.maxTimeout}m`,
    shell: profile.shell,
    requiresTTY: profile.requiresTTY ? 'Yes' : 'No',
    runAsUser: profile.runAsUser
      ? profile.runAsUserAuthMode
        ? `${profile.runAsUser} (${profile.runAsUserAuthMode})`
        : profile.runAsUser
      : '—',
    envKeys: envKeys.length > 0 ? envKeys.join(', ') : '—',
    icon: profile.icon ? 'Custom' : '—',
    createdAt: profile.createdAt || '—',
    updatedAt: profile.updatedAt || '—',
  };
}

function formatAutoflowSteps(items: Array<{ status: string }>): string {
  if (items.length === 0) return '—';
  const completed = items.filter((item) => item.status === 'completed').length;
  const parts = [`${completed}/${items.length} done`];
  for (const [status, label] of [
    ['running', 'running'],
    ['failed', 'failed'],
    ['canceled', 'canceled'],
    ['skipped', 'skipped'],
  ] as const) {
    const count = items.filter((item) => item.status === status).length;
    if (count > 0) parts.push(`${count} ${label}`);
  }
  return parts.join(', ');
}
const aiRunnerStatusSchema = z.object({
  maxConcurrentRuns: z.number(),
  schedulesGloballyEnabled: z.boolean(),
  queued: z.number(),
  running: z.number(),
  retrying: z.number(),
});
const aiRunnerSettingsSchema = z
  .object({
    schedulesGloballyEnabled: z.boolean(),
    autoflowMode: z.enum(['sequential', 'parallel']),
    artifactBaseDir: z.string(),
    maxConcurrentRuns: z.number(),
    historyRetentionDays: z.number(),
    mongoRetentionDays: z.number(),
    artifactRetentionDays: z.number(),
    defaultArtifactBaseDir: z.string(),
    defaultMaxConcurrentRuns: z.number(),
    defaultHistoryRetentionDays: z.number(),
    defaultMongoRetentionDays: z.number(),
    defaultArtifactRetentionDays: z.number(),
    updatedAt: z.string().nullable().optional(),
  })
  .loose();

function formatSettingValue(value: string | number, defaultValue: string | number): string {
  return value === defaultValue ? `${value} (default)` : `${value} (default: ${defaultValue})`;
}

function formatRetentionDays(days: number, defaultDays: number): string {
  const label = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;
  return days === defaultDays
    ? `${label(days)} (default)`
    : `${label(days)} (default: ${label(defaultDays)})`;
}
const bundlePreviewSchema = z.object({
  valid: z.boolean(),
  resources: z.record(
    z.string(),
    z.object({
      incoming: z.number(),
      conflicts: z.number(),
    })
  ),
  conflicts: z.array(
    z.object({
      resource: z.string(),
      key: z.string(),
      label: z.string(),
      existingId: z.string().optional(),
      incomingSummary: z.string(),
    })
  ),
  missingReferences: z.array(z.string()),
});
const pollInterval = 1000;
const runInProgress = ['queued', 'running', 'retrying'];
const statusSchema = z.object({ status: z.string() }).loose();
const outputSchema = z.object({
  resumeCursor: z.string(),
  text: z.string(),
  status: z.string().optional(),
});

function exampleRunnerInput(
  resourceName: string,
  actionName: string
): Record<string, unknown> | undefined {
  if (resourceName === runResource && actionName === 'start') {
    return {
      agentProfileId: 'PROFILE_ID',
      workspaceId: 'WORKSPACE_ID',
      content: 'Summarize the test results.',
    };
  }
  if (resourceName === profilesResource && actionName === 'create') {
    return {
      name: 'Claude Code',
      slug: 'claude-code',
      agentType: 'claude-code',
      invocationTemplate: 'claude -p "$PROMPT"',
      defaultTimeout: 30,
      maxTimeout: 60,
      shell: '/bin/bash',
      requiresTTY: false,
      env: {},
      enabled: true,
    };
  }
  if (resourceName === profilesResource && actionName === 'update') {
    return {
      defaultTimeout: 45,
      enabled: true,
    };
  }
  if (resourceName === profilesResource && actionName === 'lock') {
    return {
      locked: true,
    };
  }
  if (resourceName === profilesResource && actionName === 'validate') {
    return {
      invocationTemplate: 'claude -p "$PROMPT"',
      shell: '/bin/bash',
    };
  }
  if (resourceName === workspacesResource && actionName === 'create') {
    return {
      name: 'App Repo',
      path: '/srv/projects/app',
    };
  }
  if (resourceName === workspacesResource && actionName === 'update') {
    return {
      name: 'App Repo',
      enabled: true,
    };
  }
  if (resourceName === workspacesResource && actionName === 'detect-git') {
    return {
      path: '/srv/projects/app',
    };
  }
  if (resourceName === promptTemplatesResource && actionName === 'create') {
    return {
      name: 'Code review',
      description: 'Review repository changes for safety and clarity.',
      content: 'Review changes in <AREA> focusing on <FOCUS>.',
      tags: ['review'],
    };
  }
  if (resourceName === promptTemplatesResource && actionName === 'update') {
    return {
      description: 'Updated review instructions.',
      tags: ['review', 'security'],
    };
  }
  if (resourceName === flowResource && (actionName === 'create' || actionName === 'launch')) {
    return {
      name: 'Review changes',
      mode: 'sequential',
      continueOnFailure: false,
      items: [
        {
          name: 'Summarize',
          promptContent: 'Summarize the changes in this repository.',
          agentProfileId: 'PROFILE_ID',
          workingDirectory: '/srv/projects/app',
          timeout: 30,
        },
      ],
    };
  }
  if (resourceName === flowResource && actionName === 'update') {
    return {
      name: 'Review changes',
      description: 'Updated multi-step workflow.',
      continueOnFailure: true,
    };
  }
  if (resourceName === attachmentsResource && actionName === 'upload') {
    return {
      files: [
        {
          name: 'notes.txt',
          contentType: 'text/plain',
          size: 5,
          data: 'aGVsbG8=',
        },
      ],
    };
  }
  if (resourceName === settingsResource && actionName === 'update') {
    return {
      schedulesGloballyEnabled: true,
      autoflowMode: 'sequential',
      maxConcurrentRuns: 3,
    };
  }
  if (resourceName === bundleResource && actionName === 'preview') {
    return {
      bundle: {
        kind: 'servermon.ai-runner.bundle',
        version: 1,
        exportedAt: '2026-01-01T00:00:00.000Z',
        resources: { profiles: [] },
      },
      selectedResources: ['profiles'],
    };
  }
  return undefined;
}

export function describeRunnerResources(resources: CliCatalog['resources']) {
  return resources.map((resource) => {
    const { name, actions } = resource;
    if (name !== 'ai-runner' && !name.startsWith('ai-runner.')) return resource;

    const commands: CliCatalog['resources'][number]['actions'] = actions.map((action) => {
      const direct = ['list', 'get', 'create', 'update'].includes(action.name);
      const command = direct ? action.name + ' ' + name : 'run ' + name + ' ' + action.name;
      const id = action.idField ? ' ID' : '';
      const needsInput =
        [
          'create',
          'update',
          'lock',
          'validate',
          'detect-git',
          'bulk-update',
          'launch',
          'preview',
          'import',
        ].includes(action.name) ||
        (name === runResource && action.name === 'start');
      let flags = needsInput ? ' --input FILE' : '';
      if (action.name === 'output') {
        flags =
          name === runResource
            ? ' [--stream NAME] [--cursor CURSOR] [--follow]'
            : ' [--cursor CURSOR] [--follow]';
      }
      if (name === runResource && action.name === 'list')
        flags = ' [--filter status STATUS] [--cursor CURSOR]';
      if (name === 'ai-runner.attachments' && action.name === 'upload') flags = ' --file PATH';
      if (action.confirmation === true) flags += ' -y';

      const exampleInput = exampleRunnerInput(name, action.name);
      return {
        ...action,
        usage: 'servermon ' + command + id + flags,
        ...(exampleInput && { exampleInput }),
      };
    });

    const get = actions.find((action) => action.name === 'get');
    if (get && (name === runResource || name === flowResource)) {
      commands.push({
        name: 'wait',
        scope: get.scope,
        clientOnly: true,
        description: 'Wait for the status to become terminal. A timeout leaves the work running.',
        usage: 'servermon run ' + name + ' wait ID [--timeout SECONDS]',
        timeoutSeconds: { default: 600, minimum: 1, maximum: 3600 },
      });
    }

    return { ...resource, actions: commands };
  });
}

function timeoutMs(value: string | undefined) {
  const seconds = value === undefined ? 600 : Number(value);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) {
    throw new CliError('INVALID_INPUT', 'Provide a timeout from 1 to 3600 seconds.');
  }
  return seconds * 1000;
}

function parseRunnerResponse<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (!result.success) throw new CliError('INCOMPATIBLE_VERSION', 'Invalid AI Runner response.');
  return result.data;
}

function pollUntil(deadline: number) {
  return delay(Math.max(0, Math.min(pollInterval, deadline - performance.now())));
}

async function readUploads(paths: string[]) {
  const uploadUsage = 'servermon run ai-runner.attachments upload --file PATH';
  if (paths.length > MAX_PROMPT_ATTACHMENTS) {
    throw new CliError(
      'INVALID_INPUT',
      'Upload at most ' + MAX_PROMPT_ATTACHMENTS + ' files (received ' + paths.length + ').',
      [uploadUsage]
    );
  }
  let total = 0;
  const files = [];
  for (const path of paths) {
    let bytes;
    try {
      bytes = await readCliBytes(createReadStream(path), MAX_PROMPT_ATTACHMENT_BYTES);
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError(
        'INVALID_INPUT',
        'Could not read attachment file "' + escapeText(path) + '".',
        [uploadUsage]
      );
    }
    total += bytes.length;
    if (total > MAX_PROMPT_ATTACHMENTS_TOTAL_BYTES) {
      throw new CliError('INPUT_TOO_LARGE', 'Attachment files exceed the total size limit.');
    }
    files.push({ name: basename(path), size: bytes.length, data: bytes.toString('base64') });
  }
  return files;
}

function runnerActionUsage(
  resource: string,
  action: string,
  descriptor: ReturnType<typeof findCliAction>,
  options: { includeInput?: boolean; includeConfirm?: boolean } = {}
) {
  const direct = ['list', 'get', 'create', 'update'].includes(action);
  const command = direct ? action + ' ' + resource : 'run ' + resource + ' ' + action;
  const id = 'idField' in descriptor ? ' ID' : '';
  const attachmentFlag = descriptor.key === 'ai.attachments.upload' ? ' --file PATH' : '';
  const inputFlag = options.includeInput ? ' --input FILE' : '';
  const confirmFlag = options.includeConfirm ? ' -y' : '';
  return 'servermon ' + command + id + attachmentFlag + inputFlag + confirmFlag;
}

export async function invokeAiRunner(
  args: CliArgs,
  resource: string,
  action: string,
  identifier?: string
) {
  if (action === 'wait' && (resource === runResource || resource === flowResource)) {
    checkOptions(args, ['timeout']);
    if (identifier === undefined && args.values.input === undefined) {
      throw new CliError('INVALID_INPUT', 'Provide the target ID.', [
        'servermon run ' + resource + ' wait ID [--timeout SECONDS]',
      ]);
    }
    const input = await buildCliInput(args, resource, 'get', identifier);
    const timeout = timeoutMs(args.values.timeout);
    const credentials = await resolveCredentials(args.values.context);
    const deadline = performance.now() + timeout;
    const active = resource === runResource ? runInProgress : ['running'];
    for (;;) {
      const response = await cliRequest(credentials, '/resources/' + resource + '/get', input);
      const data = parseRunnerResponse(statusSchema, response.data);
      if (!active.includes(data.status)) return { ...response, data: { ...data, timedOut: false } };
      if (performance.now() >= deadline) return { ...response, data: { ...data, timedOut: true } };
      await pollUntil(deadline);
    }
  }

  const descriptor = findCliAction(resource, action);
  const allowed = ['input'];
  if (action === 'list') {
    if ('filters' in descriptor) allowed.push('filter');
    if (resource === runResource || resource === logsResource) allowed.push('limit');
    if (resource === runResource) allowed.push('cursor');
  }
  if (action === 'output') {
    allowed.push('cursor');
    if (resource === runResource) allowed.push('stream');
  }
  if (descriptor.key === 'ai.runs.start' || descriptor.key === 'ai.schedules.run-now') {
    allowed.push('idempotencyKey');
  }
  if (descriptor.key === 'ai.attachments.upload') allowed.push('file');
  if ('confirmation' in descriptor) allowed.push('yes');
  checkOptions(args, allowed);
  const needsInput = inputRequiredActions.has(action) || descriptor.key === 'ai.runs.start';
  const needsConfirm = 'confirmation' in descriptor;
  if (identifier !== undefined && !('idField' in descriptor)) {
    throw new CliError('INVALID_INPUT', 'This action does not accept a positional identifier.', [
      runnerActionUsage(resource, action, descriptor, {
        includeInput: needsInput,
        includeConfirm: needsConfirm,
      }),
    ]);
  }
  if ('idField' in descriptor && identifier === undefined && args.values.input === undefined) {
    throw new CliError('INVALID_INPUT', 'Provide the target ID.', [
      runnerActionUsage(resource, action, descriptor, {
        includeInput: needsInput,
        includeConfirm: needsConfirm,
      }),
    ]);
  }
  if (needsConfirm && !args.values.yes) {
    throw new CliError('INVALID_INPUT', 'Confirm with -y or --yes.', [
      runnerActionUsage(resource, action, descriptor, {
        includeInput: needsInput,
        includeConfirm: true,
      }),
    ]);
  }
  let input: unknown;
  if (descriptor.key === 'ai.attachments.upload') {
    const uploadUsage = 'servermon run ai-runner.attachments upload --file PATH';
    if (args.values.file && args.values.file.length > 0) {
      if (args.values.input || identifier) {
        throw new CliError(
          'INVALID_INPUT',
          'Use --file alone or provide the upload JSON with --input.',
          [uploadUsage]
        );
      }
      input = parseCliInput(descriptor.schema, { files: await readUploads(args.values.file) });
    } else if (args.values.input === undefined) {
      throw new CliError(
        'INVALID_INPUT',
        'Provide at least one local file with --file PATH or upload JSON with --input FILE.',
        [uploadUsage]
      );
    } else {
      input = await buildCliInput(args, resource, action, identifier);
    }
  } else {
    if (args.values.input === undefined && needsInput) {
      throw new CliError('INVALID_INPUT', 'Provide the JSON input as --input FILE or --input -.', [
        runnerActionUsage(resource, action, descriptor, {
          includeInput: true,
          includeConfirm: needsConfirm,
        }),
      ]);
    }
    input = await buildCliInput(args, resource, action, identifier);
  }
  const credentials = await resolveCredentials(args.values.context);
  return cliRequest(credentials, '/resources/' + resource + '/' + action, input);
}

export function renderAiRunnerHuman(args: CliArgs, data: unknown, columns?: number): string {
  const [command, resource, third] = args.positionals;
  const action = command === 'run' ? third : command;
  if (resource === 'ai-runner' && action === 'status') {
    const parsed = aiRunnerStatusSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    return renderResult(
      {
        schedules: parsed.data.schedulesGloballyEnabled ? 'Enabled' : 'Disabled',
        maxConcurrentRuns: parsed.data.maxConcurrentRuns,
        queued: parsed.data.queued,
        running: parsed.data.running,
        retrying: parsed.data.retrying,
      },
      columns
    );
  }
  if (resource === settingsResource && (action === 'get' || action === 'update')) {
    const parsed = aiRunnerSettingsSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    const settings = parsed.data;
    return renderResult(
      {
        schedules: settings.schedulesGloballyEnabled ? 'Enabled' : 'Disabled',
        autoflowMode: autoflowModeLabels[settings.autoflowMode] ?? settings.autoflowMode,
        maxConcurrentRuns: formatSettingValue(
          settings.maxConcurrentRuns,
          settings.defaultMaxConcurrentRuns
        ),
        artifactBaseDir: formatSettingValue(
          settings.artifactBaseDir,
          settings.defaultArtifactBaseDir
        ),
        historyRetention: formatRetentionDays(
          settings.historyRetentionDays,
          settings.defaultHistoryRetentionDays
        ),
        mongoRetention: formatRetentionDays(
          settings.mongoRetentionDays,
          settings.defaultMongoRetentionDays
        ),
        artifactRetention: formatRetentionDays(
          settings.artifactRetentionDays,
          settings.defaultArtifactRetentionDays
        ),
        updatedAt: settings.updatedAt || '—',
      },
      columns
    );
  }
  if (resource === attachmentsResource && action === 'upload') {
    const parsed = uploadedAttachmentsSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    const { attachments } = parsed.data;
    if (attachments.length === 0) return '(no attachments uploaded)\n';
    const totalBytes = attachments.reduce((sum, item) => sum + item.size, 0);
    const summary = `Uploaded ${attachments.length} ${attachments.length === 1 ? 'attachment' : 'attachments'} (${formatBytes(totalBytes)} total):`;
    const table = renderResult(
      attachments.map((item) => ({
        name: item.name,
        type: item.contentType || '—',
        size: formatBytes(item.size),
        path: item.path,
      })),
      columns
    ).trimEnd();
    return `${summary}\n${table}\n`;
  }
  if (resource === bundleResource && action === 'preview') {
    const parsed = bundlePreviewSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    const preview = parsed.data;
    const totalIncoming = Object.values(preview.resources).reduce(
      (sum, counts) => sum + counts.incoming,
      0
    );
    const resourceRows = Object.entries(preview.resources)
      .filter(([, counts]) => counts.incoming > 0 || counts.conflicts > 0)
      .map(([key, counts]) => ({
        resource: bundleResourceLabels[key] ?? key,
        incoming: counts.incoming,
        new: Math.max(0, counts.incoming - counts.conflicts),
        conflicts: counts.conflicts,
      }));
    const sections: string[] = [
      renderResult(
        {
          status: preview.valid ? 'Ready to import' : 'Missing references',
          incoming: totalIncoming,
          conflicts: preview.conflicts.length,
          missingReferences: preview.missingReferences.length,
        },
        columns
      ).trimEnd(),
      resourceRows.length > 0
        ? 'Resources:\n' + renderResult(resourceRows, columns).trimEnd()
        : 'Resources: None selected',
      preview.conflicts.length > 0
        ? 'Conflicts:\n' +
          renderResult(
            preview.conflicts.map((conflict) => ({
              resource: bundleResourceLabels[conflict.resource] ?? conflict.resource,
              target:
                conflict.label === conflict.key
                  ? conflict.label
                  : `${conflict.label} (${conflict.key})`,
              existing: conflict.existingId ?? '—',
              summary: conflict.incomingSummary,
            })),
            columns
          ).trimEnd()
        : 'Conflicts: None',
    ];
    if (preview.missingReferences.length > 0) {
      sections.push(
        'Missing references:\n' +
          renderResult(
            preview.missingReferences.map((issue) => ({ issue })),
            columns
          ).trimEnd()
      );
    }
    return sections.join('\n\n') + '\n';
  }
  if (resource === profilesResource && action === 'list') {
    const parsed = z.array(profileSummarySchema).safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    return renderResult(
      parsed.data.map((profile) => ({
        id: profile._id,
        name: profile.name,
        slug: profile.slug,
        agent: agentTypeLabels[profile.agentType] ?? profile.agentType,
        status: formatProfileStatus(profile),
        timeout: `${profile.defaultTimeout}m / ${profile.maxTimeout}m`,
      })),
      columns
    );
  }
  if (resource === profilesResource && ['get', 'create', 'update', 'lock'].includes(action)) {
    const parsed = profileSummarySchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    return renderResult(formatProfileFields(parsed.data, parsed.data.environmentKeys), columns);
  }
  if (resource === profilesResource && action === 'details') {
    const parsed = profileDetailsSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    const profile = parsed.data;
    const envEntries = Object.entries(profile.env).sort(([a], [b]) => a.localeCompare(b));
    const summary = renderResult(
      formatProfileFields(
        profile,
        envEntries.map(([key]) => key)
      ),
      columns
    ).trimEnd();
    const template = escapeMultilineText(profile.invocationTemplate, { preserveTabs: true });
    const templateSection = `Invocation template:\n${template}`;
    const envSection =
      envEntries.length > 0
        ? 'Environment:\n' +
          renderResult(
            envEntries.map(([key, value]) => ({ key, value })),
            columns
          ).trimEnd()
        : 'Environment: None';
    return `${summary}\n\n${templateSection}\n\n${envSection}\n`;
  }
  if (resource === profilesResource && action === 'delete') {
    const parsed = deletedResourceSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    return renderResult(
      {
        id: parsed.data.id,
        deleted: parsed.data.deleted ? 'Yes' : 'No',
      },
      columns
    );
  }
  if (resource === profilesResource && (action === 'validate' || action === 'validate-saved')) {
    const parsed = profileValidationSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    const validation = parsed.data;
    const sections: string[] = [
      renderResult(
        {
          status: validation.valid ? 'Valid' : 'Invalid',
          errors: validation.errors.length,
          warnings: validation.warnings.length,
        },
        columns
      ).trimEnd(),
    ];
    if (validation.errors.length > 0) {
      sections.push(
        'Errors:\n' +
          renderResult(
            validation.errors.map((issue) => ({ issue })),
            columns
          ).trimEnd()
      );
    }
    if (validation.warnings.length > 0) {
      sections.push(
        'Warnings:\n' +
          renderResult(
            validation.warnings.map((warning) => ({ warning })),
            columns
          ).trimEnd()
      );
    }
    if (validation.previewCommand !== undefined) {
      sections.push(
        `Preview command:\n${escapeMultilineText(validation.previewCommand, { preserveTabs: true })}`
      );
    }
    return sections.join('\n\n') + '\n';
  }
  if (resource === workspacesResource && action === 'list') {
    const parsed = z.array(workspaceItemSchema).safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    return renderResult(
      parsed.data.map((workspace) => ({
        id: workspace._id,
        name: workspace.name,
        path: workspace.path,
        status: workspace.enabled ? 'Enabled' : 'Disabled',
        git: workspace.isGitRepo
          ? workspace.gitWorktreesEnabled
            ? 'Worktrees'
            : 'Repo'
          : workspace.gitWorktreesEnabled
            ? 'Worktrees (non-Git)'
            : 'No',
        blocking: workspace.blocking ? 'Yes' : 'No',
        runIn: workspace.temporaryCopyEnabled
          ? 'Temporary Copy'
          : workspace.gitWorktreesEnabled
            ? 'Git Worktree'
            : 'Original folder',
      })),
      columns
    );
  }
  if (
    resource === workspacesResource &&
    (action === 'get' || action === 'create' || action === 'update')
  ) {
    const parsed = workspaceItemSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    const workspace = parsed.data;
    return renderResult(
      {
        id: workspace._id,
        name: workspace.name,
        path: workspace.path,
        status: workspace.enabled ? 'Enabled' : 'Disabled',
        blocking: workspace.blocking ? 'Yes' : 'No',
        runIn: workspace.temporaryCopyEnabled
          ? 'Temporary Copy'
          : workspace.gitWorktreesEnabled
            ? 'Git Worktree'
            : 'Original folder',
        gitRepo: workspace.isGitRepo ? 'Yes' : 'No',
        gitWorktrees: workspace.gitWorktreesEnabled ? 'Enabled' : 'Disabled',
        gitWorktreeBaseDir: workspace.gitWorktreeBaseDir || '—',
        notes: workspace.notes || '—',
        createdAt: workspace.createdAt || '—',
        updatedAt: workspace.updatedAt || '—',
      },
      columns
    );
  }
  if (resource === workspacesResource && action === 'directories') {
    const parsed = directoriesSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    const directories = parsed.data.directories.map((directory) => escapeText(directory));
    if (directories.length === 0) return 'Known directories: None\n';
    return (
      'Known directories:\n' + directories.map((directory) => '  ' + directory).join('\n') + '\n'
    );
  }
  if (resource === workspacesResource && action === 'detect-git') {
    const parsed = workspaceDetectGitSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    return renderResult(
      {
        gitRepository: parsed.data.isGitRepo ? 'Yes' : 'No',
      },
      columns
    );
  }
  if (resource === workspacesResource && action === 'delete') {
    const parsed = deletedResourceSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    return renderResult(
      {
        id: parsed.data.id,
        deleted: parsed.data.deleted ? 'Yes' : 'No',
      },
      columns
    );
  }
  if (resource === promptTemplatesResource && action === 'list') {
    const parsed = z.array(promptTemplateItemSchema).safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    return renderResult(
      parsed.data.map((template) => {
        const variables = templateFields(template.content);
        return {
          id: template._id,
          name: template.name,
          variables: variables.length ? variables.join(', ') : '—',
          tags: template.tags.length ? template.tags.join(', ') : '—',
          description: template.description || '—',
        };
      }),
      columns
    );
  }
  if (
    resource === promptTemplatesResource &&
    (action === 'get' || action === 'create' || action === 'update')
  ) {
    const parsed = promptTemplateItemSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    const template = parsed.data;
    const variables = templateFields(template.content);
    const summary = renderResult(
      {
        id: template._id,
        name: template.name,
        description: template.description || '—',
        variables: variables.length ? variables.join(', ') : '—',
        tags: template.tags.length ? template.tags.join(', ') : '—',
        createdAt: template.createdAt || '—',
        updatedAt: template.updatedAt || '—',
      },
      columns
    );
    const content = escapeMultilineText(template.content, { preserveTabs: true });
    return `${summary}Content:\n${content}${template.content.endsWith('\n') ? '' : '\n'}`;
  }
  if (resource === promptTemplatesResource && action === 'delete') {
    const parsed = deletedResourceSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    return renderResult(
      {
        id: parsed.data.id,
        deleted: parsed.data.deleted ? 'Yes' : 'No',
      },
      columns
    );
  }
  if (resource === flowResource && action === 'list') {
    const parsed = z.array(autoflowSchema).safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    return renderResult(
      parsed.data.map((flow) => ({
        id: flow._id,
        name: flow.name,
        status: autoflowStatusLabels[flow.status] ?? flow.status,
        mode: autoflowModeLabels[flow.mode] ?? flow.mode,
        steps: formatAutoflowSteps(flow.items),
        onFailure: flow.continueOnFailure ? 'Continue' : 'Stop',
      })),
      columns
    );
  }
  if (
    resource === flowResource &&
    ['get', 'create', 'update', 'launch', 'start', 'cancel', 'wait'].includes(action)
  ) {
    const parsed = autoflowSchema.safeParse(data);
    if (!parsed.success) return renderResult(data, columns);
    const flow = parsed.data;
    const summary = renderResult(
      {
        id: flow._id,
        name: flow.name,
        description: flow.description || '—',
        status: autoflowStatusLabels[flow.status] ?? flow.status,
        mode: autoflowModeLabels[flow.mode] ?? flow.mode,
        onFailure: flow.continueOnFailure ? 'Continue' : 'Stop',
        steps: formatAutoflowSteps(flow.items),
        ...(typeof flow.timedOut === 'boolean' ? { timedOut: flow.timedOut ? 'Yes' : 'No' } : {}),
        startedAt: flow.startedAt || '—',
        finishedAt: flow.finishedAt || '—',
        createdAt: flow.createdAt || '—',
        updatedAt: flow.updatedAt || '—',
      },
      columns
    ).trimEnd();
    const stepsSection =
      flow.items.length > 0
        ? 'Steps:\n' +
          renderResult(
            flow.items.map((item, index) => ({
              step: index + 1,
              name: item.name,
              status: autoflowItemStatusLabels[item.status] ?? item.status,
              timeout: `${item.timeout}m`,
              runId: item.runId || '—',
              error: item.lastError || '—',
            })),
            columns
          ).trimEnd()
        : 'Steps: None';
    return `${summary}\n\n${stepsSection}\n`;
  }
  return renderResult(data, columns);
}

export async function followAiRunnerOutput(args: CliArgs, machine: boolean) {
  const [command, resource, action, identifier] = args.positionals;
  if (command !== 'run' || action !== 'output' || ![runResource, logsResource].includes(resource)) {
    throw new CliError('INVALID_INPUT', 'Use --follow with AI Runner run output or runner logs.');
  }
  checkOptions(args, [
    'follow',
    'timeout',
    'cursor',
    ...(resource === runResource ? ['stream'] : []),
  ]);
  const input = z
    .object({ cursor: z.string().optional() })
    .loose()
    .parse(await buildCliInput(args, resource, action, identifier));
  const timeout = timeoutMs(args.values.timeout);
  const credentials = await resolveCredentials(args.values.context);
  const deadline = performance.now() + timeout;
  let previousStatus: string | undefined;
  for (;;) {
    const response = await cliRequest(credentials, '/resources/' + resource + '/output', input);
    const data = parseRunnerResponse(outputSchema, response.data);
    if (machine && (data.text || previousStatus !== data.status)) {
      process.stdout.write(JSON.stringify(response) + '\n');
    } else if (!machine && data.text) {
      process.stdout.write(data.text.split('\n').map(escapeText).join('\n'));
    }
    previousStatus = data.status;
    input.cursor = data.resumeCursor;
    if (performance.now() >= deadline) return;
    if (response.meta.nextCursor) continue;
    if (data.status && !runInProgress.includes(data.status)) return;
    await pollUntil(deadline);
  }
}
