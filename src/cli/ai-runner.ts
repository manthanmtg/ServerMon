import { createReadStream } from 'node:fs';
import { basename } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import {
  MAX_PROMPT_ATTACHMENT_BYTES,
  MAX_PROMPT_ATTACHMENTS,
  MAX_PROMPT_ATTACHMENTS_TOTAL_BYTES,
} from '../lib/ai-runner/limits';
import { CliError, findCliAction, parseCliInput } from '../lib/cli/contract';
import { buildCliInput, checkOptions, readCliBytes, type CliArgs } from './arguments';
import { cliRequest, type CliCatalog } from './client';
import { resolveCredentials } from './contexts';
import { escapeText } from './terminal';

const runResource = 'ai-runner.runs';
const flowResource = 'ai-runner.autoflows';
const logsResource = 'ai-runner.logs';
const pollInterval = 1000;
const runInProgress = ['queued', 'running', 'retrying'];
const statusSchema = z.object({ status: z.string() }).loose();
const outputSchema = z.object({
  resumeCursor: z.string(),
  text: z.string(),
  status: z.string().optional(),
});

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

      const exampleInput =
        name === runResource && action.name === 'start'
          ? {
              agentProfileId: 'PROFILE_ID',
              workspaceId: 'WORKSPACE_ID',
              content: 'Summarize the test results.',
            }
          : undefined;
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
  if (paths.length > MAX_PROMPT_ATTACHMENTS) {
    throw new CliError('INVALID_INPUT', 'Upload at most ' + MAX_PROMPT_ATTACHMENTS + ' files.');
  }
  let total = 0;
  const files = [];
  for (const path of paths) {
    let bytes;
    try {
      bytes = await readCliBytes(createReadStream(path), MAX_PROMPT_ATTACHMENT_BYTES);
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError('INVALID_INPUT', 'Could not read an attachment file.');
    }
    total += bytes.length;
    if (total > MAX_PROMPT_ATTACHMENTS_TOTAL_BYTES) {
      throw new CliError('INPUT_TOO_LARGE', 'Attachment files exceed the total size limit.');
    }
    files.push({ name: basename(path), size: bytes.length, data: bytes.toString('base64') });
  }
  return files;
}

export async function invokeAiRunner(
  args: CliArgs,
  resource: string,
  action: string,
  identifier?: string
) {
  if (action === 'wait' && (resource === runResource || resource === flowResource)) {
    checkOptions(args, ['timeout']);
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
  if ('confirmation' in descriptor) {
    allowed.push('yes');
    if (!args.values.yes) throw new CliError('INVALID_INPUT', 'Confirm with -y or --yes.');
  }
  checkOptions(args, allowed);
  let input: unknown;
  if (descriptor.key === 'ai.attachments.upload' && args.values.file) {
    if (args.values.input || identifier) {
      throw new CliError(
        'INVALID_INPUT',
        'Use --file alone or provide the upload JSON with --input.'
      );
    }
    input = parseCliInput(descriptor.schema, { files: await readUploads(args.values.file) });
  } else {
    input = await buildCliInput(args, resource, action, identifier);
  }
  const credentials = await resolveCredentials(args.values.context);
  return cliRequest(credentials, '/resources/' + resource + '/' + action, input);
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
