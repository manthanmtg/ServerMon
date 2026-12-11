import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { z } from 'zod';
import { CLI_API_VERSION, CLI_CLIENT_VERSION, CliError } from '../lib/cli/contract';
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
  if (!entry) throw new CliError('RESOURCE_UNKNOWN', 'Unknown resource. Run servermon modules.');
  if (!action) {
    const isRunner = entry.name === 'ai-runner' || entry.name.startsWith('ai-runner.');
    const data =
      isRunner && !machine
        ? entry.actions.map(({ name, scope, usage }) => ({ action: name, scope, usage }))
        : entry;
    return { ...response, data };
  }
  const descriptor = entry.actions.find(({ name }) => name === action);
  if (!descriptor)
    throw new CliError(
      'ACTION_UNKNOWN',
      'Action unavailable. Run servermon describe ' + resource + ' to list authorized actions.'
    );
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
      process.stderr.write(
        escapeText(message) +
          (fields?.length ? ' (' + escapeText(fields.join(', ')) + ')' : '') +
          '\n'
      );
    }
    return interrupted ? 130 : failure.exitCode;
  }
}

void main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
