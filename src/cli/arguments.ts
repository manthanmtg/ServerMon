import { createReadStream } from 'node:fs';
import { Command, CommanderError, Option } from 'commander';
import {
  CLI_INPUT_LIMIT,
  CliError,
  assertCliResource,
  findCliAction,
  getCliCommandSuggestions,
  hasCliResource,
  parseCliInput,
  scriptDefinitionInputLimit,
  scriptUpdateInput,
} from '../lib/cli/contract';
import { rankFuzzyMatches } from '../lib/cli/fuzzy';

interface CliOptions {
  node?: string;
  name?: string;
  engine?: string;
  version?: string;
  memory?: string;
  dataRoot?: string;
  cpus?: string;
  port?: string;
  username?: string;
  database?: string;
  backupHours?: string;
  hostname?: string;
  backupId?: string;
  confirmName?: string;
  bind?: string;
  restartPolicy?: string;
  revision?: string;
  allow?: string[];
  manageFirewall?: boolean;
  publish?: boolean;
  hubPort?: string;
  wait?: boolean;
  caFile?: string;
  serviceFile?: string;
  srv?: string;
  tlsMode?: string;
  context?: string;
  format?: 'table' | 'json';
  server?: string;
  tokenStdin?: boolean;
  browser?: boolean;
  device?: boolean;
  input?: string;
  source?: boolean;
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

interface CommandTreeNode {
  [key: string]: CommandTreeNode | null;
}

const commandTree: CommandTreeNode = {
  terminal: null,
  run: {
    databases: Object.fromEntries(
      assertCliResource('databases')
        .actions.filter((a) => a.scope === 'execute')
        .map((a) => [a.name, null])
    ),
    'fleet.nodes': Object.fromEntries(
      assertCliResource('fleet.nodes').actions.map((a) => [a.name, null])
    ),
    'ai-runner': Object.fromEntries(
      assertCliResource('ai-runner').actions.map((a) => [a.name, null])
    ),
  },
  auth: { login: null, status: null, logout: null },
  context: { list: null },
  updates: {
    status: null,
    start: null,
    history: null,
    show: null,
    wait: null,
    logs: null,
    schedule: { show: null, set: null, disable: null },
  },
};

const knownCliOptions = [
  '--node',
  '--ca-file',
  '--service-file',
  '--srv',
  '--tls-mode',
  '--name',
  '--engine',
  '--memory',
  '--data-root',
  '--cpus',
  '--port',
  '--username',
  '--database',
  '--backup-hours',
  '--hostname',
  '--backup-id',
  '--confirm-name',
  '--bind',
  '--restart-policy',
  '--revision',
  '--allow',
  '--manage-firewall',
  '--publish',
  '--hub-port',
  '--wait',
  '--context',
  '--format',
  '--help',
  '--version',
  '--server',
  '--token-stdin',
  '--browser',
  '--device',
  '--input',
  '--source',
  '--filter',
  '--limit',
  '--cursor',
  '--yes',
  '--title',
  '--folder',
  '--release',
  '--execution',
  '--stream',
  '--timeout',
  '--follow',
  '--file',
  '--idempotency-key',
  '--check',
  '--time',
  '--timezone',
];

function extractPositionalTokens(args: string[]) {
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
  return tokens;
}

function unknownCommandError(args: string[]) {
  const tokens = extractPositionalTokens(args).map((token) => token.toLowerCase());
  if (!tokens.length) {
    return new CliError('INVALID_INPUT', 'Invalid command line. Run servermon --help.');
  }

  let node: CommandTreeNode | null = commandTree;
  const prefix: string[] = [];
  let depth = 0;
  while (node && depth < tokens.length) {
    const current = tokens[depth];
    if (!Object.hasOwn(node, current)) break;
    prefix.push(current);
    node = node[current];
    depth++;
  }

  if (prefix.length > 0 && node && Object.keys(node).length > 0) {
    const unknownChild = tokens[depth] ?? '';
    const childKeys = Object.keys(node);
    const childCandidates = childKeys.map((child) => ({
      item: 'servermon ' + [...prefix, child].join(' '),
      terms: [child, [...prefix, child].join(' ')],
    }));
    const childMatches = unknownChild
      ? rankFuzzyMatches(unknownChild, childCandidates, {
          limit: 3,
          minScore: 0.45,
          tieBreak: (a, b) => a.localeCompare(b),
        }).map((match) => match.item)
      : [];
    const fallbackChildren = childKeys
      .slice(0, 3)
      .map((child) => 'servermon ' + [...prefix, child].join(' '));
    const suggestions = childMatches.length ? childMatches : fallbackChildren;
    return new CliError(
      'INVALID_INPUT',
      'Unknown command under "' + prefix.join(' ') + '". Did you mean one of these?',
      suggestions
    );
  }

  const matches = getCliCommandSuggestions(tokens);
  if (matches.length) {
    return new CliError(
      'INVALID_INPUT',
      'Unknown command "' + tokens[0] + '". Did you mean one of these?',
      matches
    );
  }
  return new CliError(
    'INVALID_INPUT',
    'Unknown command "' + tokens[0] + '". Run servermon --help to see available commands.'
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
  const [command, subcommand, third] = tokens;
  const usage: Record<string, string> = {
    list: 'servermon list RESOURCE',
    get: 'servermon get RESOURCE [ID]',
    create: 'servermon create RESOURCE --input FILE',
    update: 'servermon update RESOURCE [ID] [OPTIONS] (see servermon update --help)',
    run: 'servermon run RESOURCE ACTION [ID]',
    describe: 'servermon describe RESOURCE [ACTION]',
  };
  const path =
    command === 'auth' && subcommand
      ? 'servermon auth ' + subcommand + ' --help'
      : command === 'updates' && subcommand === 'schedule' && third
        ? 'servermon updates schedule ' + third + ' --help'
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
  servermon --context prod terminal
  servermon --context prod terminal --node web-01
  servermon --context prod list fleet.nodes --filter status offline
  servermon create databases --node fleet-01 --name orders --engine postgres --version 17
  servermon run databases deploy orders --node fleet-01 --wait --yes
  servermon describe fleet.nodes list --format json
  servermon --context prod run system reboot -y
  servermon --context prod run apps deploy web -y
  servermon --context prod run apps rollback web --release "$release_id" -y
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
  add(login, new Option('--browser', 'Sign in through your browser on this machine.'));
  add(login, new Option('--device', 'Sign in from another browser using a device code.'));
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
  const terminal = action(
    program,
    'terminal',
    'Open an interactive shell on this instance or a Fleet node. Requires Execute permission.'
  );
  add(
    terminal,
    new Option('--node <slug-or-id>', 'Connect to a Fleet node instead of the instance.')
  );
  const tui = action(program, 'tui', 'Open the interactive ServerMon dashboard.');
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
  const updatesStatus = action(
    updates,
    'status [target]',
    'Show readiness, schedule state, and latest run.',
    'updates'
  );
  updatesStatus.addHelpText(
    'after',
    `
Examples:
  servermon --context prod updates status
  servermon --context prod updates status app
  servermon --context prod updates status agent --format json`
  );
  const updatesStart = action(
    updates,
    'start <target>',
    'Launch the configured updater for app or agent.',
    'updates'
  );
  add(updatesStart, new Option('-y, --yes', 'Confirm launching the update.'));
  updatesStart.addHelpText(
    'after',
    `
Examples:
  servermon --context prod updates start app --yes
  servermon --context prod updates start agent --yes`
  );
  const updatesHistory = action(
    updates,
    'history [target]',
    'List local app and agent update history.',
    'updates'
  );
  add(updatesHistory, new Option('--limit <count>', 'Set the maximum number of results (1-50).'));
  add(updatesHistory, new Option('--cursor <cursor>', 'Continue from the previous page.'));
  updatesHistory.addHelpText(
    'after',
    `
Examples:
  servermon --context prod updates history
  servermon --context prod updates history app --limit 20
  servermon --context prod updates history agent --cursor "$next_cursor"`
  );
  const updatesShow = action(updates, 'show <run-id>', 'Show one update run.', 'updates');
  updatesShow.addHelpText(
    'after',
    `
Examples:
  servermon --context prod updates show "$run_id"`
  );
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
  updatesWait.addHelpText(
    'after',
    `
Examples:
  servermon --context prod updates wait "$run_id"
  servermon --context prod updates wait "$run_id" --timeout 900`
  );
  const updatesLogs = action(
    updates,
    'logs <run-id>',
    'Print a bounded log snapshot for an update run.',
    'updates'
  );
  updatesLogs.addHelpText(
    'after',
    `
Examples:
  servermon --context prod updates logs "$run_id"`
  );

  const updatesSchedule = updates
    .command('schedule')
    .description('Inspect and manage daily auto-update schedules.');
  updatesSchedule.addHelpText(
    'after',
    `
Examples:
  servermon --context prod updates schedule show
  servermon --context prod updates schedule set app --time 03:00 --timezone Asia/Kolkata --yes
  servermon --context prod updates schedule disable agent --yes`
  );
  const scheduleShow = action(
    updatesSchedule,
    'show [target]',
    'Show daily schedules.',
    'updates',
    'schedule'
  );
  scheduleShow.addHelpText(
    'after',
    `
Examples:
  servermon --context prod updates schedule show
  servermon --context prod updates schedule show app`
  );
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
  scheduleSet.addHelpText(
    'after',
    `
Examples:
  servermon --context prod updates schedule set app --time 03:00 --timezone Asia/Kolkata --yes
  servermon --context prod updates schedule set agent --time 04:30 --timezone UTC --yes`
  );
  const scheduleDisable = action(
    updatesSchedule,
    'disable <target>',
    'Disable future automatic launches.',
    'updates',
    'schedule'
  );
  add(scheduleDisable, new Option('-y, --yes', 'Confirm disabling the schedule.'));
  scheduleDisable.addHelpText(
    'after',
    `
Examples:
  servermon --context prod updates schedule disable app --yes
  servermon --context prod updates schedule disable agent --yes`
  );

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
  const get = action(program, 'get <resource> [id]', 'Read a single resource record.');
  add(get, inputOption());
  add(
    get,
    new Option(
      '--service-file <path>',
      'Export a PostgreSQL service profile to a new file. Private CA mode requires ca.crt.'
    )
  );
  add(get, new Option('--ca-file <path>', 'Save a database CA to a new PEM file.'));
  add(get, new Option('--source', 'Show a saved script’s source. Requires Execute permission.'));
  const update = action(program, 'update <resource> [id]', 'Update an existing resource record.');
  add(update, inputOption());
  addMetadataOptions(update);
  const run = action(program, 'run <resource> <action> [id]', 'Invoke a ServerMon action.');
  for (const cmd of [list, get, create, run, tui])
    add(cmd, new Option('--node <slug>', 'Database target, Fleet slug or ID (default hub).'));
  for (const cmd of [create, run]) {
    add(cmd, new Option('--name <name>', 'New database instance name.'));
    add(cmd, new Option('--port <port>', 'Local database or public endpoint port.'));
    add(cmd, new Option('--backup-hours <hours>', 'Encrypted backup interval (0 disables).'));
    add(
      cmd,
      new Option('--data-root <path>', 'Existing host directory for a new or restored database.')
    );
    add(cmd, new Option('--hostname <host>', 'Database certificate or endpoint hostname.'));
  }
  add(list, new Option('--database <id>', 'Database for the recovery point list.'));
  add(create, new Option('--database <name>', 'Initial database name.'));
  add(create, new Option('--engine <engine>', 'Database engine (postgres, mysql, mongo).'));
  add(create, new Option('--version <version>', 'Database engine major version.'));
  add(create, new Option('--memory <MiB>', 'Database memory limit.'));
  add(create, new Option('--cpus <count>', 'Database CPU limit.'));
  add(create, new Option('--username <name>', 'Database application user.'));
  add(create, new Option('--restart-policy <policy>', 'Database restart policy.'));
  add(
    create,
    new Option(
      '--publish',
      'Deploy, create the first encrypted backup and publish through the hub.'
    )
  );
  add(
    create,
    new Option('--hub-port <port>', 'Hub TCP port for --publish (automatic if omitted).')
  );
  add(
    create,
    new Option('--wait', 'Wait until the published database is listening. Requires read access.')
  );
  add(create, new Option('--timeout <seconds>', 'Limit the wait for --publish.'));
  add(create, new Option('-y, --yes', 'Confirm public deployment.'));
  for (const cmd of [create, run]) {
    add(
      cmd,
      new Option('--tls-mode <mode>', 'Database endpoint certificate (letsencrypt or private).')
    );
    add(cmd, new Option('--srv <mode>', 'Database DNS discovery (manual or cloudflare).'));
    add(
      cmd,
      new Option('--manage-firewall', 'Manage UFW rules on the hub for this database publication.')
    );
    cmd.addOption(
      new Option(
        '--allow <cidr>',
        'Repeat for each client CIDR, or use "all" to allow login attempts from any IP.'
      ).argParser((v: string, previous: string[] = []) => [...previous, ...v.split(',')])
    );
  }
  add(run, new Option('--bind <ip>', 'Hub gateway interface address.'));
  add(run, new Option('--backup-id <uuid>', 'Recovery point to restore.'));
  add(run, new Option('--revision <number>', 'Require this database revision.'));
  add(run, new Option('--confirm-name <name>', 'Exact name of the retired database to purge.'));
  add(run, new Option('--wait', 'Wait for the submitted database job. Requires read access.'));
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
  add(run, new Option('--timeout <seconds>', 'Limit job wait or follow time.'));
  add(
    run,
    new Option('--follow', 'Follow AI Runner output. JSON mode emits one envelope per line.')
  );
  add(
    run,
    new Option('--idempotency-key <key>', 'Deduplicate an AI Runner or database job submission.')
  );
  run.addOption(
    new Option(
      '--file <path>',
      'Upload a local AI Runner attachment. Repeat for more files.'
    ).argParser((value: string, previous: string[] = []) => [...previous, value])
  );
  add(run, new Option('-y, --yes', 'Confirm actions that require explicit approval.'));
  run.addHelpText(
    'after',
    `
Examples:
  servermon --context prod run system health
  servermon --context prod run system reboot -y
  servermon --context prod run apps deploy web -y
  servermon --context prod run apps rollback web --release "$release_id" -y
  servermon --context prod run script-runner.scripts start "$script_id" -y
  servermon --context prod run crons start "$job_id" -y
  servermon --context prod run endpoints logs billing-hook --limit 20`
  );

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
      const [command, resource, ...rest] = extractPositionalTokens(args);
      if (command && !program.commands.some((candidate) => candidate.name() === command)) {
        throw unknownCommandError(args);
      }
      if (
        command &&
        resource &&
        ['list', 'get', 'create', 'update', 'run', 'describe'].includes(command) &&
        !hasCliResource(resource)
      ) {
        assertCliResource(resource, command, rest);
      }
      const unknownFlagMatch = error.message.match(/unknown option '([^']+)'/i);
      const unknownFlag = unknownFlagMatch?.[1]?.split('=')[0];
      const optionMatches = unknownFlag
        ? rankFuzzyMatches(
            unknownFlag,
            knownCliOptions.map((opt) => ({ item: opt, terms: [opt, opt.replace(/^--/, '')] })),
            { limit: 3, minScore: 0.55 }
          ).map((match) => match.item)
        : [];
      const didYouMean = optionMatches.length
        ? ' Did you mean ' + optionMatches.join(', ') + '?'
        : '';
      throw new CliError(
        'INVALID_INPUT',
        'Unknown option' +
          (unknownFlag ? ' "' + unknownFlag + '"' : '') +
          '.' +
          didYouMean +
          ' Run servermon ' +
          (command ? command + ' ' : '') +
          '--help for accepted options.',
        optionMatches.length ? optionMatches : undefined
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
  const scriptUpdate = descriptor.key === 'scripts.update' && args.positionals[0] === 'update';
  const schema = scriptUpdate ? scriptUpdateInput : descriptor.schema;
  const options = args.values;
  if (options.input !== undefined) {
    const aiRunner = resource.startsWith('ai-runner.');
    const mergeIdentifier =
      (aiRunner ||
        scriptUpdate ||
        resource === 'crons' ||
        descriptor.key === 'scripts.edit' ||
        descriptor.key === 'schedules.update') &&
      identifier !== undefined &&
      'idField' in descriptor;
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
      const limit = scriptUpdate
        ? scriptDefinitionInputLimit
        : 'inputLimit' in descriptor
          ? descriptor.inputLimit
          : CLI_INPUT_LIMIT;
      const raw: unknown = JSON.parse(await readCliText(stream, limit));
      if (
        (aiRunner || mergeIdentifier) &&
        typeof raw === 'object' &&
        raw !== null &&
        !Array.isArray(raw)
      ) {
        if (mergeIdentifier && Object.hasOwn(raw, descriptor.idField)) {
          throw new CliError('INVALID_INPUT', 'Supply the identifier only once.');
        }
        if (options.idempotencyKey !== undefined && Object.hasOwn(raw, 'idempotencyKey')) {
          throw new CliError('INVALID_INPUT', 'Supply the idempotency key only once.');
        }
        const input = {
          ...raw,
          ...(mergeIdentifier && { [descriptor.idField]: identifier }),
          ...(options.yes && { confirm: true }),
          ...(options.idempotencyKey !== undefined && { idempotencyKey: options.idempotencyKey }),
        };
        const parsed = parseCliInput(schema, input);
        return aiRunner ? input : parsed;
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
        'Use each declared filter once. Run servermon describe ' + resource + ' ' + action + '.'
      );
    }
    body[key] = entry.slice(separator + 1);
  }
  return parseCliInput(schema, body);
}
