import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  decodeStoredPromptAttachments,
  materializePromptAttachments,
  MAX_PROMPT_ATTACHMENTS_TOTAL_BYTES,
} from '@/lib/ai-runner/attachments';
import { isGitRepository } from '@/lib/ai-runner/git-worktree';
import { readAIRunnerLogEntries } from '@/lib/ai-runner/logs';
import { AIRunnerSubmissionConflict } from '@/lib/ai-runner/queue';
import { AIRunnerBulkScheduleUpdateError, getAIRunnerService } from '@/lib/ai-runner/service';
import type {
  AIRunnerExecuteRequest,
  AIRunnerProfileDTO,
  AIRunnerRunDTO,
} from '@/modules/ai-runner/types';
import type { AiRunnerCliAction } from './ai-runner-contract';
import { readAiLogOutput, readAiRunOutput } from './ai-runner-output';
import { CliError, parseCliInput } from './contract';
import { invalidCursor, page, readCursor } from './pagination';

function required<T>(value: T | null | undefined | false, name: string): T {
  if (value === null || value === undefined || value === false) {
    throw new CliError('RECORD_NOT_FOUND', name + ' not found.');
  }
  return value;
}

function profileSummary({
  env,
  invocationTemplate: _invocationTemplate,
  ...profile
}: AIRunnerProfileDTO) {
  return { ...profile, environmentKeys: Object.keys(env).sort() };
}

function runSummary(run: AIRunnerRunDTO) {
  const {
    _id,
    status,
    jobStatus,
    promptId,
    scheduleId,
    autoflowId,
    autoflowItemId,
    agentProfileId,
    workspaceId,
    temporaryCopyEnabled,
    workingDirectory,
    triggeredBy,
    queuedAt,
    startedAt,
    finishedAt,
    exitCode,
    durationSeconds,
    attemptCount,
    maxAttempts,
    lastOutputAt,
    resourceUsage,
    recoveryState,
  } = run;
  return {
    _id,
    status,
    jobStatus,
    promptId,
    scheduleId,
    autoflowId,
    autoflowItemId,
    agentProfileId,
    workspaceId,
    temporaryCopyEnabled,
    workingDirectory,
    triggeredBy,
    queuedAt,
    startedAt,
    finishedAt,
    exitCode,
    durationSeconds,
    attemptCount,
    maxAttempts,
    lastOutputAt,
    resourceUsage,
    recoveryState,
  };
}

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

async function startRun(request: AIRunnerExecuteRequest, idempotencyKey?: string) {
  const service = getAIRunnerService();
  const options = idempotencyKey
    ? { submission: { key: hash(idempotencyKey), fingerprint: hash(JSON.stringify(request)) } }
    : undefined;
  const run = options
    ? await service.executeRun(request, options)
    : await service.executeRun(request);
  return runSummary(run);
}

const runCursor = z.strictObject({
  id: z.string().regex(/^[\da-f]{24}$/i),
  filter: z.string(),
});

export async function handleAiRunnerCliAction(descriptor: AiRunnerCliAction, body: unknown) {
  try {
    return await dispatchAiRunnerCliAction(descriptor, body);
  } catch (error) {
    if (error instanceof AIRunnerSubmissionConflict) throw new CliError('CONFLICT', error.message);
    if (error instanceof AIRunnerBulkScheduleUpdateError) {
      throw new CliError(
        'INVALID_INPUT',
        error.message,
        error.rowErrors.map(({ id, field }) => id + '.' + field)
      );
    }
    if (error instanceof Error) {
      if ('code' in error && error.code === 11000) {
        throw new CliError(
          'CONFLICT',
          'An AI Runner record with the same unique value already exists.'
        );
      }
      if (error.name === 'CastError' || error.name === 'ValidationError') {
        throw new CliError('INVALID_INPUT', 'Invalid AI Runner record fields.');
      }
      if (
        ['Profile not found', 'Schedule not found', 'Saved prompt not found'].includes(
          error.message
        )
      ) {
        throw new CliError('RECORD_NOT_FOUND', error.message + '.');
      }
      if (/^(Cannot (edit|delete)|Workspace is blocked)/.test(error.message)) {
        throw new CliError('CONFLICT', error.message);
      }
      if (
        /^(Invalid cron expression|Agent profile is |(Prompt|Profile|Workspace) is not available|Working directory |Prompt content )/.test(
          error.message
        )
      ) {
        throw new CliError('INVALID_INPUT', error.message);
      }
    }
    throw error;
  }
}

async function dispatchAiRunnerCliAction(descriptor: AiRunnerCliAction, body: unknown) {
  const service = getAIRunnerService();
  switch (descriptor.key) {
    case 'ai.status': {
      parseCliInput(descriptor.schema, body);
      const [settings, active] = await Promise.all([
        service.getSettings(),
        service.getActiveRuns(),
      ]);
      return {
        data: {
          maxConcurrentRuns: settings.maxConcurrentRuns,
          schedulesGloballyEnabled: settings.schedulesGloballyEnabled,
          queued: active.filter((run) => run.status === 'queued').length,
          running: active.filter((run) => run.status === 'running').length,
          retrying: active.filter((run) => run.status === 'retrying').length,
        },
      };
    }
    case 'ai.runs.list': {
      const { limit, cursor, ...filters } = parseCliInput(descriptor.schema, body);
      const filter = hash(JSON.stringify(filters));
      const previous = cursor ? readCursor(cursor, runCursor) : undefined;
      if (previous && previous.filter !== filter) throw invalidCursor();
      const { runs } = await service.listRuns({
        ...filters,
        literalSearch: true,
        byId: true,
        beforeId: previous?.id,
        limit: limit + 1,
      });
      return page(runs, limit, runSummary, (run) => ({ id: run._id, filter }));
    }
    case 'ai.runs.get': {
      const { id } = parseCliInput(descriptor.schema, body);
      return { data: runSummary(required(await service.getRunMetadata(id), 'AI Runner run')) };
    }
    case 'ai.runs.active':
      parseCliInput(descriptor.schema, body);
      return { data: (await service.getActiveRuns()).map(runSummary) };
    case 'ai.runs.start': {
      const {
        confirm: _confirm,
        idempotencyKey,
        ...request
      } = parseCliInput(descriptor.schema, body);
      if (!request.promptId && !request.type) request.type = 'inline';
      return { data: await startRun({ ...request, triggeredBy: 'manual' }, idempotencyKey) };
    }
    case 'ai.runs.output': {
      const { id, stream, cursor } = parseCliInput(descriptor.schema, body);
      const run = required(await service.getRunMetadata(id), 'AI Runner run');
      return readAiRunOutput(run, stream, cursor, () => service.getRun(id));
    }
    case 'ai.runs.cancel': {
      const { id } = parseCliInput(descriptor.schema, body);
      required(await service.getRunMetadata(id), 'AI Runner run');
      if (!(await service.killRun(id))) {
        throw new CliError('CONFLICT', 'This run is already in a terminal state.');
      }
      return { data: { id, cancellationRequested: true } };
    }
    case 'ai.profiles.list':
      parseCliInput(descriptor.schema, body);
      return { data: (await service.listProfiles()).map(profileSummary) };
    case 'ai.profiles.get':
    case 'ai.profiles.details': {
      const { id } = parseCliInput(descriptor.schema, body);
      const profile = required(await service.getProfile(id), 'Agent profile');
      return { data: descriptor.key === 'ai.profiles.details' ? profile : profileSummary(profile) };
    }
    case 'ai.profiles.create':
      return {
        data: profileSummary(await service.createProfile(parseCliInput(descriptor.schema, body))),
      };
    case 'ai.profiles.update': {
      const { id, ...patch } = parseCliInput(descriptor.schema, body);
      return {
        data: profileSummary(required(await service.updateProfile(id, patch), 'Agent profile')),
      };
    }
    case 'ai.profiles.lock': {
      const { id, ...patch } = parseCliInput(descriptor.schema, body);
      return {
        data: profileSummary(required(await service.lockProfile(id, patch), 'Agent profile')),
      };
    }
    case 'ai.profiles.delete': {
      const { id, force } = parseCliInput(descriptor.schema, body);
      required(await service.deleteProfile(id, { force }), 'Agent profile');
      return { data: { id, deleted: true } };
    }
    case 'ai.profiles.validate':
      return {
        data: await service.validateProfileTemplate(parseCliInput(descriptor.schema, body)),
      };
    case 'ai.profiles.validate-saved': {
      const { id } = parseCliInput(descriptor.schema, body);
      const profile = required(await service.getProfile(id), 'Agent profile');
      const { previewCommand: _previewCommand, ...result } =
        await service.validateProfileTemplate(profile);
      return { data: result };
    }
    case 'ai.profiles.test': {
      const { id } = parseCliInput(descriptor.schema, body);
      return { data: runSummary(await service.testProfile(id)) };
    }
    case 'ai.prompts.list': {
      parseCliInput(descriptor.schema, body);
      return {
        data: (await service.listPrompts()).map(
          ({ content: _content, attachments, ...prompt }) => ({
            ...prompt,
            attachments: attachments.map(({ data: _data, ...attachment }) => attachment),
          })
        ),
      };
    }
    case 'ai.prompts.get': {
      const { id } = parseCliInput(descriptor.schema, body);
      return { data: required(await service.getPrompt(id), 'Saved prompt') };
    }
    case 'ai.prompts.create':
      return { data: await service.createPrompt(parseCliInput(descriptor.schema, body)) };
    case 'ai.prompts.update': {
      const { id, ...patch } = parseCliInput(descriptor.schema, body);
      return { data: required(await service.updatePrompt(id, patch), 'Saved prompt') };
    }
    case 'ai.prompts.delete': {
      const { id, force } = parseCliInput(descriptor.schema, body);
      required(await service.deletePrompt(id, { force }), 'Saved prompt');
      return { data: { id, deleted: true } };
    }
    case 'ai.prompt-templates.list':
      parseCliInput(descriptor.schema, body);
      return { data: await service.listPromptTemplates() };
    case 'ai.prompt-templates.get': {
      const { id } = parseCliInput(descriptor.schema, body);
      return {
        data: required(
          (await service.listPromptTemplates()).find((row) => row._id === id),
          'Prompt template'
        ),
      };
    }
    case 'ai.prompt-templates.create':
      return { data: await service.createPromptTemplate(parseCliInput(descriptor.schema, body)) };
    case 'ai.prompt-templates.update': {
      const { id, ...patch } = parseCliInput(descriptor.schema, body);
      return { data: required(await service.updatePromptTemplate(id, patch), 'Prompt template') };
    }
    case 'ai.prompt-templates.delete': {
      const { id } = parseCliInput(descriptor.schema, body);
      required(await service.deletePromptTemplate(id), 'Prompt template');
      return { data: { id, deleted: true } };
    }
    case 'ai.workspaces.list':
      parseCliInput(descriptor.schema, body);
      return { data: await service.listWorkspaces() };
    case 'ai.workspaces.get': {
      const { id } = parseCliInput(descriptor.schema, body);
      return {
        data: required(
          (await service.listWorkspaces()).find((row) => row._id === id),
          'Workspace'
        ),
      };
    }
    case 'ai.workspaces.directories':
      parseCliInput(descriptor.schema, body);
      return { data: await service.listKnownDirectories() };
    case 'ai.workspaces.detect-git': {
      const { path } = parseCliInput(descriptor.schema, body);
      return { data: { isGitRepo: await isGitRepository(path) } };
    }
    case 'ai.workspaces.create':
      return { data: await service.createWorkspace(parseCliInput(descriptor.schema, body)) };
    case 'ai.workspaces.update': {
      const { id, ...patch } = parseCliInput(descriptor.schema, body);
      return { data: required(await service.updateWorkspace(id, patch), 'Workspace') };
    }
    case 'ai.workspaces.delete': {
      const { id, force } = parseCliInput(descriptor.schema, body);
      required(await service.deleteWorkspace(id, { force }), 'Workspace');
      return { data: { id, deleted: true } };
    }
    case 'ai.schedules.list': {
      const { promptId, agentProfileId, workspaceId } = parseCliInput(descriptor.schema, body);
      return {
        data: (await service.listSchedules()).filter(
          (schedule) =>
            (!promptId || schedule.promptId === promptId) &&
            (!agentProfileId || schedule.agentProfileId === agentProfileId) &&
            (!workspaceId || schedule.workspaceId === workspaceId)
        ),
      };
    }
    case 'ai.schedules.get': {
      const { id } = parseCliInput(descriptor.schema, body);
      return {
        data: required(
          (await service.listSchedules()).find((row) => row._id === id),
          'Schedule'
        ),
      };
    }
    case 'ai.schedules.create':
      return { data: await service.createSchedule(parseCliInput(descriptor.schema, body)) };
    case 'ai.schedules.update': {
      const { id, ...patch } = parseCliInput(descriptor.schema, body);
      return { data: required(await service.updateSchedule(id, patch), 'Schedule') };
    }
    case 'ai.schedules.bulk-update': {
      const { updates } = parseCliInput(descriptor.schema, body);
      return { data: await service.bulkUpdateSchedules(updates) };
    }
    case 'ai.schedules.enable':
    case 'ai.schedules.disable': {
      const { id } = parseCliInput(descriptor.schema, body);
      return {
        data: required(
          await service.updateSchedule(id, {
            enabled: descriptor.key === 'ai.schedules.enable',
          }),
          'Schedule'
        ),
      };
    }
    case 'ai.schedules.toggle': {
      const { id } = parseCliInput(descriptor.schema, body);
      return { data: required(await service.toggleSchedule(id), 'Schedule') };
    }
    case 'ai.schedules.delete': {
      const { id } = parseCliInput(descriptor.schema, body);
      required(await service.deleteSchedule(id), 'Schedule');
      return { data: { id, deleted: true } };
    }
    case 'ai.schedules.run-now': {
      const { id, idempotencyKey } = parseCliInput(descriptor.schema, body);
      return { data: await startRun({ scheduleId: id, triggeredBy: 'manual' }, idempotencyKey) };
    }
    case 'ai.autoflows.list':
      parseCliInput(descriptor.schema, body);
      return { data: await service.listAutoflows() };
    case 'ai.autoflows.get': {
      const { id } = parseCliInput(descriptor.schema, body);
      return { data: required(await service.getAutoflow(id), 'AutoFlow') };
    }
    case 'ai.autoflows.create':
      return {
        data: await service.createAutoflow({
          ...parseCliInput(descriptor.schema, body),
          startImmediately: false,
        }),
      };
    case 'ai.autoflows.update': {
      const { id, ...patch } = parseCliInput(descriptor.schema, body);
      return { data: required(await service.updateAutoflow(id, patch), 'AutoFlow') };
    }
    case 'ai.autoflows.launch': {
      const { confirm: _confirm, ...flow } = parseCliInput(descriptor.schema, body);
      return { data: await service.createAutoflow({ ...flow, startImmediately: true }) };
    }
    case 'ai.autoflows.start': {
      const { id } = parseCliInput(descriptor.schema, body);
      return { data: required(await service.startAutoflow(id), 'AutoFlow') };
    }
    case 'ai.autoflows.cancel': {
      const { id } = parseCliInput(descriptor.schema, body);
      return { data: required(await service.cancelAutoflow(id), 'AutoFlow') };
    }
    case 'ai.settings.get':
      parseCliInput(descriptor.schema, body);
      return { data: await service.getSettings() };
    case 'ai.settings.update':
      return { data: await service.updateSettings(parseCliInput(descriptor.schema, body)) };
    case 'ai.logs.list': {
      const { limit } = parseCliInput(descriptor.schema, body);
      const { entries } = await readAIRunnerLogEntries(limit);
      return { data: entries };
    }
    case 'ai.logs.output': {
      const { cursor } = parseCliInput(descriptor.schema, body);
      return readAiLogOutput(cursor);
    }
    case 'ai.attachments.upload': {
      const { files } = parseCliInput(descriptor.schema, body);
      const attachments = decodeStoredPromptAttachments(files);
      const size = attachments.reduce((sum, attachment) => sum + attachment.data.byteLength, 0);
      if (
        size > MAX_PROMPT_ATTACHMENTS_TOTAL_BYTES ||
        attachments.some((file) => file.size !== file.data.byteLength)
      ) {
        throw new CliError(
          'INVALID_INPUT',
          'Attachment sizes must match the file bytes and fit the total limit.',
          ['files']
        );
      }
      const paths = await materializePromptAttachments(attachments);
      return {
        data: {
          attachments: attachments.map(({ name, size, contentType }, index) => ({
            name,
            size,
            contentType,
            path: paths[index],
          })),
        },
      };
    }
    case 'ai.bundle.export': {
      const { resources } = parseCliInput(descriptor.schema, body);
      return {
        data: await service.exportBundle(
          resources ?? [
            'settings',
            'profiles',
            'workspaces',
            'prompts',
            'promptTemplates',
            'schedules',
          ]
        ),
      };
    }
    case 'ai.bundle.preview': {
      const { bundle, selectedResources } = parseCliInput(descriptor.schema, body);
      return { data: await service.previewImportBundle(bundle, selectedResources) };
    }
    case 'ai.bundle.import': {
      const { confirm: _confirm, ...input } = parseCliInput(descriptor.schema, body);
      return { data: await service.importBundle(input) };
    }
  }
}
