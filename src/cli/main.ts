import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { z } from 'zod';
import {
  CLI_API_VERSION,
  CLI_CLIENT_VERSION,
  CliError,
  getCliResourceSuggestions,
} from '../lib/cli/contract';
import {
  buildCliInput,
  checkOptions,
  parseCliArguments,
  readCliText,
  type CliArgs,
} from './arguments';
import { cliRequest, cliResourcesSchema, readCapabilities } from './client';
import {
  defaultContext,
  listContexts,
  removeContext,
  resolveCredentials,
  saveContext,
  validateContext,
  validateServer,
  validateToken,
} from './contexts';
import { escapeText, renderResult } from './terminal';
import { runUpdateSelf } from './update';
import { describeRunnerResources, followAiRunnerOutput, invokeAiRunner } from './ai-runner';
import { invokeServermonUpdates, renderUpdatesHuman } from './servermon-updates';

function localMeta(requestId: string = randomUUID()) {
  return { apiVersion: CLI_API_VERSION, requestId };
}

function localResult(data: unknown) {
  return { success: true as const, data, meta: localMeta() };
}

const record = z.record(z.string(), z.unknown());
async function readToken(machine: boolean, useStdin: boolean) {
  if (useStdin) {
    try {
      return validateToken((await readCliText(process.stdin, 256)).trim());
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError('INVALID_TOKEN', 'Could not read a token from stdin.');
    }
  }
  if (machine || !process.stdin.isTTY || !process.stderr.isTTY) {
    throw new CliError('INVALID_TOKEN', 'Use --token-stdin when signing in without a terminal.');
  }
  const hidden = new Writable({
    write(_chunk, _encoding, next) {
      next();
    },
  });
  const prompt = createInterface({ input: process.stdin, output: hidden, terminal: true });
  const interrupted = new AbortController();
  prompt.once('SIGINT', () => interrupted.abort());
  process.stderr.write('ServerMon CLI token: ');
  try {
    return validateToken((await prompt.question('', { signal: interrupted.signal })).trim());
  } finally {
    prompt.close();
    process.stderr.write('\n');
  }
}

function invalidCommand(): never {
  throw new CliError('INVALID_INPUT', 'Invalid command. Run servermon --help.');
}

async function authenticate(args: CliArgs, machine: boolean) {
  const [, action] = args.positionals;
  const options = args.values;
  const name = options.context ?? defaultContext;
  switch (action) {
    case 'login': {
      if (!options.server) throw new CliError('INVALID_INPUT', 'Auth login requires --server URL.');
      const server = validateServer(options.server);
      const token = await readToken(machine, options.tokenStdin === true);
      await cliRequest({ server, token }, '/session');
      await saveContext(name, { server, token });
      return localResult({ context: name, server });
    }
    case 'status': {
      const credential = await resolveCredentials(options.context);
      const session = await cliRequest(credential, '/session');
      return {
        ...session,
        data: {
          ...record.parse(session.data),
          context: credential.source === 'context' ? name : null,
          server: credential.server,
          source: credential.source,
        },
      };
    }
    case 'logout':
      await removeContext(name);
      return localResult({ context: name, removed: true });
    default:
      return invalidCommand();
  }
}

async function discover(args: CliArgs, machine: boolean) {
  const [command, resource, action] = args.positionals;
  const credential = await resolveCredentials(args.values.context);
  const response = await readCapabilities(credential);
  const resources = describeRunnerResources(response.data.resources);
  if (command === 'modules') return { ...response, data: resources };
  const entry = resources.find(({ name }) => name === resource);
  if (!entry) {
    const suggestions = getCliResourceSuggestions(resource);
    throw new CliError(
      'RESOURCE_UNKNOWN',
      suggestions.length
        ? 'Unknown resource. Try one of the listed resource commands.'
        : 'Unknown resource. Run servermon modules.',
      suggestions
    );
  }
  if (!action) {
    const isRunner = entry.name === 'ai-runner' || entry.name.startsWith('ai-runner.');
    const data =
      isRunner && !machine
        ? entry.actions.map(({ name, scope, usage }) => ({ action: name, scope, usage }))
        : entry;
    return { ...response, data };
  }
  const descriptor = entry.actions.find(({ name }) => name === action);
  if (!descriptor) {
    const distance = (left: string, right: string) => {
      const row = Array.from({ length: right.length + 1 }, (_, index) => index);
      for (let i = 1; i <= left.length; i++) {
        let diagonal = row[0];
        row[0] = i;
        for (let j = 1; j <= right.length; j++) {
          const above = row[j];
          row[j] = Math.min(
            row[j] + 1,
            row[j - 1] + 1,
            diagonal + (left[i - 1] === right[j - 1] ? 0 : 1)
          );
          diagonal = above;
        }
      }
      return row[right.length];
    };
    const suggestions = entry.actions
      .map((available) => {
        const aiUsage =
          'usage' in available && typeof available.usage === 'string' ? available.usage : undefined;
        const direct = ['list', 'get', 'create', 'update'].includes(available.name);
        const usage =
          aiUsage ??
          (direct
            ? 'servermon ' + available.name + ' ' + resource
            : 'servermon run ' + resource + ' ' + available.name);
        return {
          name: available.name,
          score:
            1 -
            distance(action, available.name) / Math.max(action.length, available.name.length, 1),
          usage,
        };
      })
      .filter(({ name, score }) => name.toLowerCase() !== action.toLowerCase() && score >= 0.55)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map(({ usage }) => usage);
    throw new CliError(
      'ACTION_UNKNOWN',
      suggestions.length
        ? 'Action unavailable. Try one of the authorized commands.'
        : 'Action unavailable. Run servermon describe ' + resource + ' to list authorized actions.',
      suggestions
    );
  }
  return { ...response, data: descriptor };
}

async function execute(args: CliArgs, machine: boolean) {
  const [command, resource, third, fourth] = args.positionals;
  switch (command) {
    case 'auth':
      return authenticate(args, machine);
    case 'context':
      if (args.values.context) invalidCommand();
      return localResult(await listContexts());
    case 'modules':
    case 'describe':
      return discover(args, machine);
    case 'create': {
      checkOptions(args, ['input']);
      if (args.values.input === undefined) {
        throw new CliError(
          'INVALID_INPUT',
          'Provide the complete record as --input FILE or --input -.'
        );
      }
      if (resource.startsWith('ai-runner.')) return invokeAiRunner(args, resource, 'create');
      const input = await buildCliInput(args, resource, 'create');
      const credentials = await resolveCredentials(args.values.context);
      return cliRequest(credentials, '/resources/' + resource + '/create', input);
    }
    case 'update-self': {
      checkOptions(args, ['check']);
      return localResult(await runUpdateSelf(args, machine));
    }
    case 'updates':
      return invokeServermonUpdates(args, machine);
    case 'list':
    case 'get':
    case 'update':
    case 'run': {
      const action = command === 'run' ? third : command;
      const identifier = command === 'get' || command === 'update' ? third : fourth;
      if (resource === 'ai-runner' || resource.startsWith('ai-runner.')) {
        return invokeAiRunner(args, resource, action, identifier);
      }
      if (resource === 'system' && action === 'reboot') {
        checkOptions(args, ['yes']);
        if (!args.values.yes) {
          throw new CliError('INVALID_INPUT', 'Confirm reboot with -y or --yes.');
        }
      } else if (resource === 'script-runner.scripts' && action === 'update') {
        checkOptions(args, ['input', 'title', 'folder']);
      } else if (resource === 'script-runner.runs' && action === 'output') {
        checkOptions(args, ['cursor']);
      } else if (resource === 'endpoints' && ['enable', 'disable', 'duplicate'].includes(action)) {
        checkOptions(args, []);
      } else if (resource === 'endpoints' && action === 'logs') {
        checkOptions(args, ['limit', 'cursor']);
      } else if (resource === 'endpoints' && action === 'output') {
        checkOptions(args, ['execution']);
      } else if (resource === 'endpoints' && action === 'delete') {
        checkOptions(args, ['yes']);
        if (!args.values.yes) {
          throw new CliError('INVALID_INPUT', 'Confirm with -y or --yes.');
        }
      } else if (
        (resource === 'script-runner.scripts' && ['start', 'delete'].includes(action)) ||
        (resource === 'script-runner.runs' && action === 'rerun') ||
        (resource === 'script-runner.schedules' && action === 'delete')
      ) {
        checkOptions(args, ['yes']);
        if (!args.values.yes) {
          throw new CliError('INVALID_INPUT', 'Confirm with -y or --yes.');
        }
      } else if (resource === 'apps' && ['deploy', 'rollback', 'delete'].includes(action)) {
        checkOptions(args, action === 'rollback' ? ['yes', 'release'] : ['yes']);
        if (!args.values.yes) {
          throw new CliError('INVALID_INPUT', 'Confirm with -y or --yes.');
        }
      } else {
        checkOptions(args, action === 'list' ? ['input', 'filter', 'limit', 'cursor'] : ['input']);
      }
      const input = await buildCliInput(args, resource, action, identifier);
      const credentials = await resolveCredentials(args.values.context);
      return cliRequest(credentials, '/resources/' + resource + '/' + action, input);
    }
    default:
      return invalidCommand();
  }
}

async function main(argv: string[]) {
  const jsonRequested = argv.some(
    (arg, index) => arg === '--format=json' || (arg === '--format' && argv[index + 1] === 'json')
  );
  let machine =
    jsonRequested ||
    (!process.stdout.isTTY &&
      !argv.some(
        (arg, index) =>
          arg === '--format=table' || (arg === '--format' && argv[index + 1] === 'table')
      ));
  try {
    if (argv.includes('--version') || argv.includes('-V')) {
      const payload = localResult({ version: CLI_CLIENT_VERSION });
      process.stdout.write(machine ? JSON.stringify(payload) + '\n' : CLI_CLIENT_VERSION + '\n');
      return 0;
    }
    const args = parseCliArguments(argv);
    if ('help' in args) {
      process.stdout.write(
        jsonRequested ? JSON.stringify(localResult({ help: args.help })) + '\n' : args.help
      );
      return 0;
    }
    machine = args.values.format ? args.values.format === 'json' : !process.stdout.isTTY;
    if (args.values.context !== undefined) validateContext(args.values.context);
    if (args.positionals[0] === 'tui') {
      if (machine || !process.stdin.isTTY || !process.stdout.isTTY || process.env.TERM === 'dumb') {
        throw new CliError(
          'INVALID_INPUT',
          'The TUI requires an interactive terminal. Use servermon modules for JSON or piped output.'
        );
      }
      const credentials = await resolveCredentials(args.values.context);
      const catalog = await readCapabilities(credentials);
      const { openTui } = await import('./tui/index.js');
      await openTui(
        credentials,
        catalog.data,
        credentials.source === 'environment'
          ? 'Environment'
          : (args.values.context ?? defaultContext)
      );
      return 0;
    }
    if (args.values.follow) {
      await followAiRunnerOutput(args, machine);
      return 0;
    }
    const result = await execute(args, machine);
    if (machine) {
      process.stdout.write(JSON.stringify(result) + '\n');
    } else if (args.positionals[0] === 'updates') {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderUpdatesHuman(args, result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else {
      const data =
        args.positionals[0] === 'modules'
          ? cliResourcesSchema.parse(result.data).map(({ name, description, actions }) => ({
              name,
              description,
              actions: actions.map((action) => action.name).join(', '),
            }))
          : result.data;
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderResult(data) + (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    }
    return 0;
  } catch (error) {
    const interrupted = error instanceof Error && error.name === 'AbortError';
    const failure =
      error instanceof CliError
        ? error
        : new CliError(
            'INTERNAL_ERROR',
            interrupted ? 'Interrupted.' : 'The CLI could not complete the request.'
          );
    const { code, message, fields, requestId } = failure;
    if (machine) {
      process.stderr.write(
        JSON.stringify({
          success: false,
          error: { code: interrupted ? 'INTERRUPTED' : code, message, fields },
          meta: localMeta(requestId),
        }) + '\n'
      );
    } else {
      const suggestions = fields?.filter((field) => field.startsWith('servermon '));
      const otherFields = fields?.filter((field) => !field.startsWith('servermon '));
      process.stderr.write(
        escapeText(message) +
          (suggestions?.length
            ? '\n' + suggestions.map((suggestion) => '  Try: ' + escapeText(suggestion)).join('\n')
            : '') +
          (otherFields?.length ? ' (' + escapeText(otherFields.join(', ')) + ')' : '') +
          '\n'
      );
    }
    return interrupted ? 130 : failure.exitCode;
  }
}

void main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
