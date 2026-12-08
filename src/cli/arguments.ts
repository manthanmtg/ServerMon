import { createReadStream } from 'node:fs';
import { Command, CommanderError, Option } from 'commander';
import { CLI_INPUT_LIMIT, CliError, findCliAction, parseCliInput } from '../lib/cli/contract';

interface CliOptions {
  context?: string;
  format?: 'table' | 'json';
  server?: string;
  tokenStdin?: boolean;
  input?: string;
  filter?: string[];
  limit?: string;
  cursor?: string;
  yes?: boolean;
  title?: string;
  folder?: string;
  release?: string;
  execution?: string;
  check?: boolean;
}

export interface CliArgs {
  positionals: string[];
  values: CliOptions;
}

function normalizeFilters(args: string[]) {
  // Commander takes one value per flag. Keep the two-word filter syntax too.
  const normalized: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--') {
      normalized.push(...args.slice(index));
      break;
    }
    const key = args[index + 1];
    const value = args[index + 2];
    if (
      arg === '--filter' &&
      key &&
      !key.startsWith('-') &&
      !key.includes('=') &&
      value &&
      !value.startsWith('-')
    ) {
      normalized.push('--filter=' + key + '=' + value);
      index += 2;
    } else {
      normalized.push(arg);
    }
  }
  return normalized;
}

export function parseCliArguments(args: string[]): CliArgs | { help: string } {
  let help = '';
  let invocation: CliArgs | undefined;
  const program = new Command()
    .name('servermon')
    .description('Inspect and manage a ServerMon instance.')
    .configureHelp({ showGlobalOptions: true })
    .configureOutput({
      writeOut: (output) => {
        help += output;
      },
      writeErr: () => undefined,
      getOutHelpWidth: () => process.stdout.columns ?? 80,
    })
    .exitOverride()
    .allowExcessArguments(false);

  const seen = new Set<string>();
  function add(cmd: Command, option: Option) {
    cmd.addOption(option);
    cmd.on('option:' + option.name(), () => {
      if (seen.has(option.name())) {
        throw new CliError('INVALID_INPUT', 'An option was supplied more than once.');
      }
      seen.add(option.name());
    });
  }

  function action(parent: Command, syntax: string, description: string, group?: string) {
    return parent
      .command(syntax)
      .description(description)
      .action(function (this: Command) {
        const operands = this.processedArgs.filter((value: unknown) => typeof value === 'string');
        invocation = {
          positionals: [...(group ? [group] : []), this.name(), ...operands],
          values: this.optsWithGlobals<CliOptions>(),
        };
      });
  }

  add(program, new Option('--context <name>', 'Select a saved ServerMon instance.'));
  add(
    program,
    new Option('--format <format>', 'Choose terminal tables or a JSON envelope.').choices([
      'table',
      'json',
    ])
  );
  program.addHelpText(
    'after',
    `
Examples:
  servermon --context prod list fleet.nodes --filter status offline
  servermon describe fleet.nodes list --format json
  servermon --context prod run system reboot -y
  servermon --context prod run apps deploy web -y
  servermon --context prod run script-runner.scripts start "$script_id" -y`
  );

  const auth = program.command('auth').description('Manage CLI credentials.');
  const login = action(auth, 'login', 'Validate and save a CLI token.', 'auth');
  add(login, new Option('--server <url>', 'ServerMon server origin.'));
  add(login, new Option('--token-stdin', 'Read the token from stdin.'));
  action(auth, 'status', 'Check the selected credential.', 'auth');
  action(auth, 'logout', 'Remove credentials from the selected context.', 'auth');
  const context = program.command('context').description('Manage saved ServerMon instances.');
  // Bare `servermon context` behaves as `context list` instead of erroring.
  context.action(function (this: Command) {
    invocation = {
      positionals: ['context'],
      values: this.optsWithGlobals<CliOptions>(),
    };
  });
  action(context, 'list', 'List saved instances.', 'context');
  action(program, 'modules', 'List resources and their actions.');
  action(program, 'tui', 'Open the interactive ServerMon dashboard.');
  action(
    program,
    'describe <resource> [action]',
    'Show accepted action input and required permissions.'
  );
  const updateSelf = action(
    program,
    'update-self',
    'Update the installed CLI from the connected server.'
  );
  add(updateSelf, new Option('--check', 'Report the available version without installing.'));

  const inputOption = () =>
    new Option('--input <file>', 'Read a JSON object from a file or - for stdin.');
  function addListOptions(command: Command) {
    command.addOption(
      new Option(
        '--filter <key=value>',
        'Apply a filter. KEY VALUE also works. Repeat for multiple filters.'
      ).argParser((value: string, previous: string[] = []) => [...previous, value])
    );
    add(command, new Option('--limit <count>', 'Set the maximum number of results.'));
    add(command, new Option('--cursor <cursor>', 'Continue from the previous page.'));
  }
  function addMetadataOptions(command: Command) {
    add(command, new Option('--title <title>', 'Set the title of a saved script.'));
    add(command, new Option('--folder <folder>', 'Set the folder of a saved script.'));
  }
  const list = action(program, 'list <resource>', 'List and filter resource records.');
  const create = action(
    program,
    'create <resource>',
    'Create a resource record from a JSON input.'
  );
  add(create, inputOption());
  add(list, inputOption());
  addListOptions(list);
  add(action(program, 'get <resource> [id]', 'Read a single resource record.'), inputOption());
  const update = action(program, 'update <resource> [id]', 'Update an existing resource record.');
  add(update, inputOption());
  addMetadataOptions(update);
  const run = action(program, 'run <resource> <action> [id]', 'Invoke a ServerMon action.');
  add(run, inputOption());
  addListOptions(run);
  addMetadataOptions(run);
  add(run, new Option('--release <id>', 'Set the target release id for an app rollback.'));
  add(
    run,
    new Option('--execution <id>', 'Select one execution of an endpoint for the output action.')
  );
  add(run, new Option('-y, --yes', 'Confirm actions that require explicit approval.'));

  if (!args.length) return { help: program.helpInformation() };
  try {
    program.parse(normalizeFilters(args), { from: 'user' });
    if (invocation) return invocation;
  } catch (error) {
    if (error instanceof CliError) throw error;
    if (!(error instanceof CommanderError)) throw error;
    if (error.exitCode === 0 && help) return { help };
    if (error.code === 'commander.invalidArgument') {
      throw new CliError('INVALID_INPUT', 'Choose --format table or --format json.');
    }
    if (
      error.code === 'commander.missingArgument' ||
      error.code === 'commander.optionMissingArgument'
    ) {
      throw new CliError(
        'INVALID_INPUT',
        'A required argument is missing. Run servermon COMMAND --help.'
      );
    }
  }
  // Keep one structured error in JSON mode and avoid echoing values from argv.
  throw new CliError('INVALID_INPUT', 'Invalid command line. Run servermon --help.');
}

export function checkOptions(args: CliArgs, allowed: readonly string[]) {
  const globalOptions = ['context', 'format'];
  for (const option of Object.keys(args.values)) {
    if (!globalOptions.includes(option) && !allowed.includes(option)) {
      throw new CliError(
        'INVALID_INPUT',
        'Option --' + option + ' is unavailable for this command.'
      );
    }
  }
}

export async function readCliText(stream: AsyncIterable<Buffer | Uint8Array>, limit: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > limit) throw new CliError('INPUT_TOO_LARGE', 'Input exceeds the size limit.');
    chunks.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

export async function buildCliInput(
  args: CliArgs,
  resource: string,
  action: string,
  identifier?: string
) {
  const descriptor = findCliAction(resource, action);
  const { schema } = descriptor;
  const options = args.values;
  if (options.input !== undefined) {
    if (
      identifier !== undefined ||
      options.filter ||
      options.limit !== undefined ||
      options.cursor !== undefined ||
      options.title !== undefined ||
      options.folder !== undefined ||
      options.release !== undefined ||
      options.execution !== undefined
    ) {
      throw new CliError('INVALID_INPUT', 'Use --input as the complete action input.');
    }
    try {
      const stream = options.input === '-' ? process.stdin : createReadStream(options.input);
      const raw: unknown = JSON.parse(await readCliText(stream, CLI_INPUT_LIMIT));
      return parseCliInput(schema, raw);
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError('INVALID_INPUT', 'Could not read a UTF-8 JSON object from --input.');
    }
  }

  const body: Record<string, unknown> = {};
  if (identifier !== undefined) {
    if (!('idField' in descriptor)) {
      throw new CliError('INVALID_INPUT', 'This action does not accept a positional identifier.');
    }
    body[descriptor.idField] = identifier;
  }
  if (options.limit !== undefined) body.limit = Number(options.limit);
  if (options.cursor !== undefined) body.cursor = options.cursor;
  if (options.yes) body.confirm = true;
  if (options.title !== undefined) body.title = options.title;
  if (options.folder !== undefined) body.folder = options.folder;
  if (options.release !== undefined) body.releaseId = options.release;
  if (options.execution !== undefined) body.executionId = options.execution;
  const filters: readonly string[] = 'filters' in descriptor ? descriptor.filters : [];
  for (const entry of options.filter ?? []) {
    const separator = entry.indexOf('=');
    const key = entry.slice(0, separator);
    if (separator < 1 || !filters.includes(key) || Object.hasOwn(body, key)) {
      throw new CliError(
        'INVALID_INPUT',
        'Use each declared filter once. Run servermon describe RESOURCE list.'
      );
    }
    body[key] = entry.slice(separator + 1);
  }
  return parseCliInput(schema, body);
}
