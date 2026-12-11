import { createReadStream } from 'node:fs';
import { Command, CommanderError, Option } from 'commander';
import {
  CLI_INPUT_LIMIT,
  CliError,
  findCliAction,
  getCliActionSuggestions,
  parseCliInput,
} from '../lib/cli/contract';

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
  stream?: string;
  timeout?: string;
  follow?: boolean;
  file?: string[];
  idempotencyKey?: string;
  check?: boolean;
  time?: string;
  timezone?: string;
}

export interface CliArgs {
  positionals: string[];
  values: CliOptions;
}

const rootCommands = [
  'auth',
  'context',
  'modules',
  'tui',
  'describe',
  'update-self',
  'updates',
  'list',
  'get',
  'create',
  'update',
  'run',
];
const commandAliases: Record<string, string[]> = {
  login: ['servermon auth login'],
  logout: ['servermon auth logout'],
  status: ['servermon auth status'],
};

function editDistance(left: string, right: string) {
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
}

function unknownCommandError(args: string[]) {
  let candidate: string | undefined;
  let candidateIndex = -1;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--context' || arg === '--format') {
      index++;
      continue;
    }
    if (arg.startsWith('--context=') || arg.startsWith('--format=')) continue;
    if (!arg.startsWith('-')) {
      candidate = arg.toLowerCase();
      candidateIndex = index;
      break;
    }
  }
  if (!candidate)
    return new CliError('INVALID_INPUT', 'Invalid command line. Run servermon --help.');
  const child = args[candidateIndex + 1]?.toLowerCase();
  const children: Record<string, string[]> = {
    auth: ['login', 'status', 'logout'],
    context: ['list'],
    updates: ['status', 'start', 'history', 'show', 'wait', 'logs', 'schedule'],
  };
  const childMatches = children[candidate]
    ?.map((command) => ({ command, distance: editDistance(child ?? '', command) }))
    .filter(
      ({ command, distance }) =>
        distance > 0 && distance <= Math.max(1, Math.floor(command.length / 3))
    )
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 2)
    .map(({ command }) => 'servermon ' + candidate + ' ' + command);
  if (childMatches?.length) {
    return new CliError(
      'INVALID_INPUT',
      'Unknown command under "' + candidate + '".',
      childMatches
    );
  }
  const matches = [
    ...(commandAliases[candidate] ?? []),
    ...getCliActionSuggestions(candidate),
    ...rootCommands
      .map((command) => ({ command, distance: editDistance(candidate, command) }))
      .filter(({ command, distance }) => distance <= Math.max(1, Math.floor(command.length / 3)))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 3)
      .map(({ command }) => 'servermon ' + command),
  ].slice(0, 3);
  if (matches.length) {
    return new CliError('INVALID_INPUT', 'Unknown command "' + candidate + '".', matches);
  }
  return new CliError(
    'INVALID_INPUT',
    'Unknown command "' + candidate + '". Run servermon --help to see available commands.'
  );
}

function missingArgumentMessage(args: string[]) {
  const tokens: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--context' || arg === '--format') {
      index++;
      continue;
    }
    if (arg.startsWith('--context=') || arg.startsWith('--format=')) continue;
    if (!arg.startsWith('-')) tokens.push(arg);
  }
  const [command, subcommand] = tokens;
  const usage: Record<string, string> = {
    list: 'servermon list RESOURCE',
    get: 'servermon get RESOURCE [ID]',
    create: 'servermon create RESOURCE --input FILE',
    update: 'servermon update RESOURCE [ID] --input FILE',
    run: 'servermon run RESOURCE ACTION [ID]',
    describe: 'servermon describe RESOURCE [ACTION]',
  };
  const path =
    command === 'auth' && subcommand
      ? 'servermon auth ' + subcommand + ' --help'
      : command === 'updates' && subcommand
        ? 'servermon updates ' + subcommand + ' --help'
        : usage[command];
  return path
    ? 'A required argument is missing. Usage: ' + path
    : 'A required argument is missing. Run servermon COMMAND --help.';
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

  function action(parent: Command, syntax: string, description: string, ...groups: string[]) {
    return parent
      .command(syntax)
      .description(description)
      .action(function (this: Command) {
        const operands = this.processedArgs.filter((value: unknown) => typeof value === 'string');
        invocation = {
          positionals: [...groups, this.name(), ...operands],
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
Discovery:
  servermon --context prod modules
  servermon --context prod describe ai-runner.runs
  servermon --context prod describe ai-runner.runs start --format json

Examples:
  servermon --context prod list fleet.nodes --filter status offline
  servermon describe fleet.nodes list --format json
  servermon --context prod run system reboot -y
  servermon --context prod run apps deploy web -y
  servermon --context prod run script-runner.scripts start "$script_id" -y
  servermon --context prod run ai-runner.runs start --input task.json -y
  servermon --context prod run ai-runner.runs wait "$run_id" --timeout 600
  servermon --context prod run ai-runner.runs output "$run_id" --follow
  servermon --context prod updates status
  servermon --context prod updates start app --yes
  servermon --context prod updates start agent --yes
  servermon --context prod updates schedule set app --time 03:00 --timezone Asia/Kolkata --yes`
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
    'Update the installed CLI client from the connected server.'
  );
  add(updateSelf, new Option('--check', 'Report the available version without installing.'));

  const updates = program
    .command('updates')
    .description('Inspect and manage ServerMon app and local agent updates.');
  updates.action(function (this: Command) {
    invocation = {
      positionals: ['updates'],
      values: this.optsWithGlobals<CliOptions>(),
    };
  });
  updates.addHelpText(
    'after',
    `
Examples:
  servermon updates
  servermon --context prod updates status app
  servermon --context prod updates status agent --format json
  servermon --context prod updates start app --yes
  servermon --context prod updates start agent --yes
  servermon --context prod updates wait "$run_id" --timeout 900
  servermon --context prod updates logs "$run_id"
  servermon --context prod updates history app --limit 20
  servermon --context prod updates schedule show
  servermon --context prod updates schedule set app --time 03:00 --timezone Asia/Kolkata --yes
  servermon --context prod updates schedule disable agent --yes`
  );
  action(updates, 'status [target]', 'Show readiness, schedule state, and latest run.', 'updates');
  const updatesStart = action(
    updates,
    'start <target>',
    'Launch the configured updater for app or agent.',
    'updates'
  );
  add(updatesStart, new Option('-y, --yes', 'Confirm launching the update.'));
  const updatesHistory = action(
    updates,
    'history [target]',
    'List local app and agent update history.',
    'updates'
  );
  add(updatesHistory, new Option('--limit <count>', 'Set the maximum number of results (1-50).'));
  add(updatesHistory, new Option('--cursor <cursor>', 'Continue from the previous page.'));
  action(updates, 'show <run-id>', 'Show one update run.', 'updates');
  const updatesWait = action(
    updates,
    'wait <run-id>',
    'Poll an update run until it reaches a terminal state.',
    'updates'
  );
  add(
    updatesWait,
    new Option('--timeout <seconds>', 'Maximum seconds to wait (1-3600, default 900).')
  );
  action(updates, 'logs <run-id>', 'Print a bounded log snapshot for an update run.', 'updates');

  const updatesSchedule = updates
    .command('schedule')
    .description('Inspect and manage daily auto-update schedules.');
  action(updatesSchedule, 'show [target]', 'Show daily schedules.', 'updates', 'schedule');
  const scheduleSet = action(
    updatesSchedule,
    'set <target>',
    'Set and enable a daily auto-update schedule.',
    'updates',
    'schedule'
  );
  add(scheduleSet, new Option('--time <HH:mm>', 'Daily run time in 24-hour HH:mm format.'));
  add(scheduleSet, new Option('--timezone <zone>', 'IANA timezone name (e.g. Asia/Kolkata).'));
  add(scheduleSet, new Option('-y, --yes', 'Confirm saving the schedule.'));
  const scheduleDisable = action(
    updatesSchedule,
    'disable <target>',
    'Disable future automatic launches.',
    'updates',
    'schedule'
  );
  add(scheduleDisable, new Option('-y, --yes', 'Confirm disabling the schedule.'));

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
  add(
    run,
    new Option('--stream <name>', 'Select combined, stdout, or stderr for AI Runner output.')
  );
  add(run, new Option('--timeout <seconds>', 'Limit AI Runner wait or follow time.'));
  add(
    run,
    new Option('--follow', 'Follow AI Runner output. JSON mode emits one envelope per line.')
  );
  add(
    run,
    new Option('--idempotency-key <key>', 'Deduplicate a retried AI Runner run submission.')
  );
  run.addOption(
    new Option(
      '--file <path>',
      'Upload a local AI Runner attachment. Repeat for more files.'
    ).argParser((value: string, previous: string[] = []) => [...previous, value])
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
    if (error.code === 'commander.unknownCommand') throw unknownCommandError(args);
    if (error.code === 'commander.unknownOption') {
      let command: string | undefined;
      for (let index = 0; index < args.length; index++) {
        const arg = args[index];
        if (arg === '--context' || arg === '--format') {
          index++;
          continue;
        }
        if (arg.startsWith('--context=') || arg.startsWith('--format=')) continue;
        if (!arg.startsWith('-')) {
          command = arg;
          break;
        }
      }
      throw new CliError(
        'INVALID_INPUT',
        'Unknown option. Run servermon ' +
          (command ? command + ' ' : '') +
          '--help for accepted options.'
      );
    }
    if (error.code === 'commander.invalidArgument') {
      throw new CliError('INVALID_INPUT', 'Choose --format table or --format json.');
    }
    if (
      error.code === 'commander.missingArgument' ||
      error.code === 'commander.optionMissingArgument'
    ) {
      throw new CliError('INVALID_INPUT', missingArgumentMessage(args));
    }
  }
  // Keep one structured error in JSON mode and avoid echoing values from argv.
  throw unknownCommandError(args);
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

export async function readCliBytes(stream: AsyncIterable<Buffer | Uint8Array>, limit: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > limit) throw new CliError('INPUT_TOO_LARGE', 'Input exceeds the size limit.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readCliText(stream: AsyncIterable<Buffer | Uint8Array>, limit: number) {
  return new TextDecoder('utf-8', { fatal: true }).decode(await readCliBytes(stream, limit));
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
    const mergeIdentifier =
      resource.startsWith('ai-runner.') && identifier !== undefined && 'idField' in descriptor;
    if (
      (identifier !== undefined && !mergeIdentifier) ||
      options.filter ||
      options.limit !== undefined ||
      options.cursor !== undefined ||
      options.title !== undefined ||
      options.folder !== undefined ||
      options.release !== undefined ||
      options.execution !== undefined ||
      options.stream !== undefined ||
      options.file !== undefined
    ) {
      throw new CliError('INVALID_INPUT', 'Use --input as the complete action input.');
    }
    try {
      const stream = options.input === '-' ? process.stdin : createReadStream(options.input);
      const limit = 'inputLimit' in descriptor ? descriptor.inputLimit : CLI_INPUT_LIMIT;
      const raw: unknown = JSON.parse(await readCliText(stream, limit));
      if (
        resource.startsWith('ai-runner.') &&
        typeof raw === 'object' &&
        raw !== null &&
        !Array.isArray(raw)
      ) {
        if (
          (mergeIdentifier && Object.hasOwn(raw, descriptor.idField)) ||
          (options.idempotencyKey !== undefined && Object.hasOwn(raw, 'idempotencyKey'))
        ) {
          throw new CliError(
            'INVALID_INPUT',
            'Supply the identifier and idempotency key only once.'
          );
        }
        const input = {
          ...raw,
          ...(mergeIdentifier && { [descriptor.idField]: identifier }),
          ...(options.yes && { confirm: true }),
          ...(options.idempotencyKey !== undefined && { idempotencyKey: options.idempotencyKey }),
        };
        parseCliInput(schema, input);
        return input;
      }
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
  if (options.stream !== undefined) body.stream = options.stream;
  if (options.idempotencyKey !== undefined) body.idempotencyKey = options.idempotencyKey;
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
