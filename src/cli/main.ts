import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { z } from 'zod';
import { CLI_API_VERSION, CliError } from '../lib/cli/contract';
import {
  buildCliInput,
  checkOptions,
  parseCliArguments,
  readCliText,
  type CliArgs,
} from './arguments';
import { cliRequest } from './client';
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

const help = `Usage: servermon [--context NAME] [--format table|json] COMMAND

  auth login --server URL [--token-stdin]    Save credentials for an instance
  auth status                              Check the selected credential
  auth logout                              Remove the selected saved credential
  context list                             List saved instances
  modules                                  List resources and their actions
  describe RESOURCE [ACTION]               Show the accepted input schema
  list fleet.nodes [--filter status VALUE] [--limit N] [--cursor CURSOR]
  get fleet.nodes SLUG
  run system health
  run system reboot -y                      Reboot the selected ServerMon host
  run fleet.nodes metrics SLUG
  list script-runner.scripts [--filter language VALUE]
  list script-runner.runs [--filter status VALUE] [--filter scriptId ID]
  get script-runner.scripts ID
  get script-runner.runs ID
  run script-runner status
  run script-runner.scripts schedule ID
  update script-runner.scripts ID [--title TITLE] [--folder FOLDER]
  run script-runner.runs stop ID

Action inputs can be a JSON object from --input FILE or --input - for stdin.
Examples:
  servermon --context prod list fleet.nodes --filter status offline
  servermon describe fleet.nodes list --format json
`;

function localMeta(requestId: string = randomUUID()) {
  return { apiVersion: CLI_API_VERSION, requestId };
}

function localResult(data: unknown) {
  return { success: true as const, data, meta: localMeta() };
}

function escapeText(text: string) {
  return Array.from(text, (char) => {
    const code = char.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159) ? ' ' : char;
  }).join('');
}

const record = z.record(z.string(), z.unknown());
const capabilitySchema = z.object({
  resources: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      actions: z.array(z.object({ name: z.string() }).passthrough()),
    })
  ),
});

function renderValue(value: unknown) {
  if (value === null || value === undefined) return '—';
  return escapeText(typeof value === 'object' ? JSON.stringify(value) : String(value));
}

function renderResult(data: unknown) {
  if (Array.isArray(data)) {
    if (!data.length) return '(no results)\n';
    const rows = data.map((row) => record.parse(row));
    const keys = Object.keys(rows[0]);
    const widths = keys.map((key) =>
      Math.max(key.length, ...rows.map((row) => renderValue(row[key]).length))
    );
    const line = (values: string[]) =>
      values
        .map((value, index) => value.padEnd(widths[index]))
        .join('  ')
        .trimEnd();
    return (
      [
        line(keys.map((key) => key.toUpperCase())),
        ...rows.map((row) => line(keys.map((key) => renderValue(row[key])))),
      ].join('\n') + '\n'
    );
  }
  return (
    Object.entries(record.parse(data))
      .map(([key, value]) => escapeText(key) + ': ' + renderValue(value))
      .join('\n') + '\n'
  );
}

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
  const [, action, ...extra] = args.positionals;
  if (extra.length) invalidCommand();
  const options = args.values;
  const name = options.context ?? defaultContext;
  switch (action) {
    case 'login': {
      checkOptions(args, ['server', 'token-stdin']);
      if (!options.server) throw new CliError('INVALID_INPUT', 'Auth login requires --server URL.');
      const server = validateServer(options.server);
      const token = await readToken(machine, options['token-stdin'] === true);
      await cliRequest({ server, token }, '/session');
      await saveContext(name, { server, token });
      return localResult({ context: name, server });
    }
    case 'status': {
      checkOptions(args, []);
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
      checkOptions(args, []);
      await removeContext(name);
      return localResult({ context: name, removed: true });
    default:
      return invalidCommand();
  }
}

async function discover(args: CliArgs) {
  checkOptions(args, []);
  const [command, resource, action, ...extra] = args.positionals;
  if (extra.length || (command === 'modules' ? resource : !resource)) invalidCommand();
  const credential = await resolveCredentials(args.values.context);
  const response = await cliRequest(credential, '/capabilities');
  const catalog = capabilitySchema.safeParse(response.data);
  if (!catalog.success)
    throw new CliError('INCOMPATIBLE_VERSION', 'Invalid ServerMon capability catalog.');
  if (command === 'modules') return { ...response, data: catalog.data.resources };
  const entry = catalog.data.resources.find(({ name }) => name === resource);
  if (!entry) throw new CliError('RESOURCE_UNKNOWN', 'Unknown resource. Run servermon modules.');
  if (!action) return { ...response, data: entry };
  const descriptor = entry.actions.find(({ name }) => name === action);
  if (!descriptor) throw new CliError('ACTION_UNKNOWN', 'Unknown action for this resource.');
  return { ...response, data: descriptor };
}

async function execute(args: CliArgs, machine: boolean) {
  const [command, resource, third, fourth, ...extra] = args.positionals;
  switch (command) {
    case 'auth':
      return authenticate(args, machine);
    case 'context':
      checkOptions(args, []);
      if (resource !== 'list' || third || args.values.context) invalidCommand();
      return localResult(await listContexts());
    case 'modules':
    case 'describe':
      return discover(args);
    case 'list':
    case 'get':
    case 'update':
    case 'run': {
      if (!resource || extra.length) invalidCommand();
      if (command === 'list' && third) invalidCommand();
      if ((command === 'get' || command === 'update') && fourth) invalidCommand();
      const action = command === 'run' ? third : command;
      if (!action) invalidCommand();
      if (resource === 'system' && action === 'reboot') {
        checkOptions(args, ['yes']);
        if (!args.values.yes) {
          throw new CliError('INVALID_INPUT', 'Confirm reboot with -y or --yes.');
        }
      } else if (resource === 'script-runner.scripts' && action === 'update') {
        checkOptions(args, ['input', 'title', 'folder']);
      } else {
        checkOptions(args, action === 'list' ? ['input', 'filter', 'limit', 'cursor'] : ['input']);
      }
      const identifier = command === 'get' || command === 'update' ? third : fourth;
      const input = await buildCliInput(args, resource, action, identifier);
      const credentials = await resolveCredentials(args.values.context);
      return cliRequest(credentials, '/resources/' + resource + '/' + action, input);
    }
    default:
      return invalidCommand();
  }
}

async function main(argv: string[]) {
  let machine =
    argv.some(
      (arg, index) => arg === '--format=json' || (arg === '--format' && argv[index + 1] === 'json')
    ) ||
    (!process.stdout.isTTY &&
      !argv.some(
        (arg, index) =>
          arg === '--format=table' || (arg === '--format' && argv[index + 1] === 'table')
      ));
  try {
    const args = parseCliArguments(argv);
    if (args.values.format && !['table', 'json'].includes(args.values.format)) {
      throw new CliError('INVALID_INPUT', 'Choose --format table or --format json.');
    }
    machine = args.values.format ? args.values.format === 'json' : !process.stdout.isTTY;
    if (args.values.context !== undefined) validateContext(args.values.context);
    if (args.values.help || argv.length === 0) {
      process.stdout.write(
        machine && args.values.format === 'json'
          ? JSON.stringify(localResult({ help })) + '\n'
          : help
      );
      return 0;
    }
    const result = await execute(args, machine);
    if (machine) {
      process.stdout.write(JSON.stringify(result) + '\n');
    } else {
      const data =
        args.positionals[0] === 'modules'
          ? capabilitySchema.shape.resources
              .parse(result.data)
              .map(({ name, description, actions }) => ({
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
