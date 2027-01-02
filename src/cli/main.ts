import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { z } from 'zod';
import {
  CLI_API_VERSION,
  CLI_CLIENT_VERSION,
  CliError,
  assertCliResource,
  findCliAction,
  getCliResourceSuggestions,
  hasScriptEditFields,
} from '../lib/cli/contract';
import { rankFuzzyMatches } from '../lib/cli/fuzzy';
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
  validateToken,
} from './contexts';
import { runBrowserLogin } from './browser-login';
import { runDeviceLogin } from './device-login';
import { resolveLoginServer } from './login-helpers';
import {
  escapeMultilineText,
  escapeText,
  renderAppDetailHuman,
  renderAppListHuman,
  renderAppOperationHuman,
  renderAuthStatusHuman,
  renderCronJobHuman,
  renderCronMutationHuman,
  renderCronRunsHuman,
  renderCronRunStatusHuman,
  renderCronsSnapshotHuman,
  renderDatabaseBackupsListHuman,
  renderDatabaseDetailHuman,
  renderDatabaseEndpointsListHuman,
  renderDatabaseJobHuman,
  renderDatabaseListHuman,
  renderEndpointDeleteHuman,
  renderEndpointLogsHuman,
  renderEndpointOutputHuman,
  renderEndpointSummaryHuman,
  renderPythonEnvironmentDetailHuman,
  renderPythonEnvironmentsListHuman,
  renderResult,
  renderScriptDetailHuman,
  renderScriptListHuman,
  renderScriptMutationHuman,
  renderScriptRunDetailHuman,
  renderScriptRunLaunchHuman,
  renderScriptRunListHuman,
  renderScriptRunOutputHuman,
  renderScriptRunStopHuman,
  renderScriptRunnerStatusHuman,
  renderScriptScheduleDeleteHuman,
  renderScriptScheduleHuman,
  renderSystemRebootHuman,
} from './terminal';
import { invokeDatabase } from './databases';
import { runUpdateSelf } from './update';
import {
  describeRunnerResources,
  followAiRunnerOutput,
  invokeAiRunner,
  renderAiRunnerHuman,
} from './ai-runner';
import { invokeServermonUpdates, renderUpdatesHuman } from './servermon-updates';

function localMeta(requestId: string = randomUUID()) {
  return { apiVersion: CLI_API_VERSION, requestId };
}

function localResult(data: unknown) {
  return { success: true as const, data, meta: localMeta() };
}

function isScriptSourceRequest(args: CliArgs) {
  const [command, resource, action] = args.positionals;
  return (
    resource === 'script-runner.scripts' &&
    ((command === 'get' && args.values.source) || (command === 'run' && action === 'source'))
  );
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
  return validateToken((await readHidden('ServerMon CLI token: ')).trim());
}

async function readHidden(label: string) {
  const hidden = new Writable({
    write(_chunk, _encoding, next) {
      next();
    },
  });
  const prompt = createInterface({ input: process.stdin, output: hidden, terminal: true });
  const interrupted = new AbortController();
  prompt.once('SIGINT', () => interrupted.abort());
  process.stderr.write(label);
  try {
    return await prompt.question('', { signal: interrupted.signal });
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
      checkOptions(args, ['server', 'tokenStdin', 'browser', 'device']);
      const modeCount =
        Number(options.tokenStdin === true) +
        Number(options.browser === true) +
        Number(options.device === true);
      if (modeCount > 1) {
        throw new CliError(
          'INVALID_INPUT',
          'Choose only one of --browser, --device, or --token-stdin.'
        );
      }
      const server = resolveLoginServer(options.server);
      if (options.browser) {
        return localResult(await runBrowserLogin({ server, contextName: name, machine }));
      }
      if (options.device) {
        return localResult(await runDeviceLogin({ server, contextName: name, machine }));
      }
      const token = await readToken(machine, options.tokenStdin === true);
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

async function discover(args: CliArgs, machine: boolean) {
  const [command, resource, action] = args.positionals;
  if (command === 'describe' && resource) {
    assertCliResource(resource, 'describe');
  }
  const credential = await resolveCredentials(args.values.context);
  const response = await readCapabilities(credential);
  const resources = describeRunnerResources(response.data.resources);
  if (command === 'modules') return { ...response, data: resources };
  const entry = resources.find(({ name }) => name === resource);
  if (!entry) {
    const suggestions = getCliResourceSuggestions(resource, 'describe');
    throw new CliError(
      'RESOURCE_UNKNOWN',
      suggestions.length
        ? 'Unknown resource "' + resource + '". Did you mean one of these?'
        : 'Unknown resource "' + resource + '". Run servermon modules.',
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
    const actionCandidates = entry.actions
      .filter((available) => available.name.toLowerCase() !== action.toLowerCase())
      .map((available) => {
        const aiUsage =
          'usage' in available && typeof available.usage === 'string' ? available.usage : undefined;
        const direct = ['list', 'get', 'create', 'update'].includes(available.name);
        const usage =
          aiUsage ??
          (direct
            ? 'servermon ' + available.name + ' ' + resource
            : 'servermon run ' + resource + ' ' + available.name);
        return { item: usage, terms: [available.name, resource + ' ' + available.name] };
      });
    const suggestions = rankFuzzyMatches(action, actionCandidates, {
      limit: 3,
      minScore: 0.5,
      tieBreak: (a, b) => a.localeCompare(b),
    }).map((match) => match.item);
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
      const extraTokens = [third, fourth].filter((value): value is string => Boolean(value));
      if (findCliAction(resource, 'create', command, extraTokens).key === 'database')
        return invokeDatabase(args, resource, 'create', undefined, machine, readHidden);
      checkOptions(args, ['input']);
      if (args.values.input === undefined) {
        const suggestions = ['servermon create ' + resource + ' --input FILE'];
        if (resource === 'script-runner.scripts') {
          suggestions.push('servermon describe script-runner.scripts create --format json');
        } else if (resource === 'crons') {
          suggestions.push('servermon describe crons create --format json');
        } else if (resource === 'endpoints') {
          suggestions.push('servermon describe endpoints create --format json');
        }
        throw new CliError(
          'INVALID_INPUT',
          'Provide the complete record as --input FILE or --input -.',
          suggestions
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
      const action = command === 'run' ? third : isScriptSourceRequest(args) ? 'source' : command;
      const identifier = command === 'get' || command === 'update' ? third : fourth;
      const extraTokens = [third, fourth].filter((value): value is string => Boolean(value));
      assertCliResource(resource, command, extraTokens);
      if (resource === 'ai-runner' || resource.startsWith('ai-runner.')) {
        return invokeAiRunner(args, resource, action, identifier);
      }
      if (findCliAction(resource, action, command, extraTokens).key === 'database')
        return invokeDatabase(args, resource, action, identifier, machine, readHidden);
      if (resource === 'system' && action === 'reboot') {
        checkOptions(args, ['yes']);
        if (identifier !== undefined) {
          throw new CliError(
            'INVALID_INPUT',
            'This action does not accept a positional identifier.',
            ['servermon run system reboot -y']
          );
        }
        if (!args.values.yes) {
          throw new CliError('INVALID_INPUT', 'Confirm reboot with -y or --yes.', [
            'servermon run system reboot -y',
          ]);
        }
      } else if (resource === 'script-runner.scripts' && action === 'update') {
        checkOptions(args, ['input', 'title', 'folder']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide the script ID.', [
            'servermon update script-runner.scripts ID --title "New title"',
            'servermon update script-runner.scripts ID --input FILE',
          ]);
        }
        if (
          args.values.input === undefined &&
          args.values.title === undefined &&
          args.values.folder === undefined
        ) {
          throw new CliError(
            'INVALID_INPUT',
            'Provide --title, --folder, or --input FILE to update this script.',
            [
              `servermon update script-runner.scripts ${identifier} --title "New title"`,
              `servermon update script-runner.scripts ${identifier} --input FILE`,
            ]
          );
        }
      } else if (resource === 'script-runner.scripts' && action === 'edit') {
        checkOptions(args, ['input']);
        if (args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide changes as --input FILE or --input -.', [
            identifier
              ? `servermon update script-runner.scripts ${identifier} --input FILE`
              : 'servermon update script-runner.scripts ID --input FILE',
            'servermon describe script-runner.scripts edit --format json',
          ]);
        }
      } else if (resource === 'script-runner.scripts' && action === 'get') {
        checkOptions(args, ['input', 'source']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide the script ID.', [
            'servermon get script-runner.scripts ID',
          ]);
        }
      } else if (resource === 'script-runner.scripts' && action === 'schedule') {
        checkOptions(args, ['input']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide the script ID.', [
            'servermon run script-runner.scripts schedule ID',
          ]);
        }
      } else if (resource === 'script-runner.schedules' && action === 'update') {
        checkOptions(args, ['input']);
        if (args.values.input === undefined) {
          throw new CliError(
            'INVALID_INPUT',
            'Provide the complete schedule as --input FILE or --input -.',
            [
              identifier
                ? `servermon update script-runner.schedules ${identifier} --input FILE`
                : 'servermon update script-runner.schedules ID --input FILE',
              'servermon describe script-runner.schedules update --format json',
            ]
          );
        }
      } else if (isScriptSourceRequest(args)) {
        checkOptions(args, ['input', 'source']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide the script ID.', [
            'servermon get script-runner.scripts ID --source',
          ]);
        }
      } else if (resource === 'script-runner.runs' && action === 'output') {
        checkOptions(args, ['cursor']);
        if (!identifier) {
          throw new CliError('INVALID_INPUT', 'Provide the run ID.', [
            'servermon run script-runner.runs output ID',
          ]);
        }
      } else if (resource === 'script-runner.runs' && action === 'stop') {
        checkOptions(args, ['input']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide the run ID.', [
            'servermon run script-runner.runs stop ID',
          ]);
        }
      } else if (resource === 'script-runner.runs' && action === 'get') {
        checkOptions(args, ['input']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide the run ID.', [
            'servermon get script-runner.runs ID',
          ]);
        }
      } else if (resource === 'crons' && ['start', 'delete'].includes(action)) {
        checkOptions(args, ['yes']);
        if (!identifier) {
          throw new CliError('INVALID_INPUT', 'Provide a cron job ID.', [
            `servermon run crons ${action} ID -y`,
          ]);
        }
        if (!args.values.yes) {
          throw new CliError(
            'INVALID_INPUT',
            `Please confirm ${action === 'delete' ? 'deleting' : 'running'} this cron job with -y or --yes.`,
            [`servermon run crons ${action} ${identifier} -y`]
          );
        }
      } else if (resource === 'crons' && action === 'runs') {
        checkOptions(args, []);
        if (!identifier) {
          throw new CliError('INVALID_INPUT', 'Provide a cron job ID.', [
            'servermon run crons runs ID',
          ]);
        }
      } else if (resource === 'crons' && action === 'get') {
        checkOptions(args, ['input']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide a cron job ID.', ['servermon get crons ID']);
        }
      } else if (resource === 'crons' && action === 'update') {
        checkOptions(args, ['input']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide a cron job ID.', [
            'servermon update crons ID --input FILE',
          ]);
        }
        if (args.values.input === undefined) {
          throw new CliError(
            'INVALID_INPUT',
            'Provide the cron job fields to update as --input FILE or --input -.',
            [
              `servermon update crons ${identifier} --input FILE`,
              'servermon describe crons update --format json',
            ]
          );
        }
      } else if (resource === 'endpoints' && action === 'get') {
        checkOptions(args, ['input']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide the endpoint slug.', [
            'servermon get endpoints SLUG',
            'servermon list endpoints',
          ]);
        }
      } else if (resource === 'python-environments' && action === 'get') {
        checkOptions(args, ['input']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide a Python environment ID.', [
            'servermon get python-environments ID',
            'servermon list python-environments',
          ]);
        }
      } else if (resource === 'apps' && action === 'get') {
        checkOptions(args, ['input']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError('INVALID_INPUT', 'Provide the app slug.', [
            'servermon get apps SLUG',
            'servermon list apps',
          ]);
        }
      } else if (resource === 'apps.operations' && action === 'get') {
        checkOptions(args, ['input']);
        if (!identifier && args.values.input === undefined) {
          throw new CliError(
            'INVALID_INPUT',
            'Provide the app operation ID (returned by deploy, rollback, or delete).',
            ['servermon get apps.operations op_UUID', 'servermon run apps deploy SLUG -y']
          );
        }
      } else if (resource === 'endpoints' && action === 'update') {
        checkOptions(args, ['input']);
        if (args.values.input === undefined) {
          throw new CliError(
            'INVALID_INPUT',
            'Provide the endpoint patch as --input FILE or --input - with the slug inside.',
            [
              'servermon update endpoints --input FILE',
              'servermon describe endpoints update --format json',
            ]
          );
        }
        if (identifier !== undefined) {
          throw new CliError(
            'INVALID_INPUT',
            'Pass the endpoint slug inside the JSON payload instead of as a positional argument.',
            [
              'servermon update endpoints --input FILE',
              'servermon describe endpoints update --format json',
            ]
          );
        }
      } else if (resource === 'endpoints' && ['enable', 'disable', 'duplicate'].includes(action)) {
        checkOptions(args, []);
        if (!identifier) {
          throw new CliError('INVALID_INPUT', 'Provide the endpoint slug.', [
            `servermon run endpoints ${action} SLUG`,
          ]);
        }
      } else if (resource === 'endpoints' && action === 'logs') {
        checkOptions(args, ['limit', 'cursor', 'filter']);
        if (!identifier) {
          throw new CliError('INVALID_INPUT', 'Provide the endpoint slug.', [
            'servermon run endpoints logs SLUG',
          ]);
        }
      } else if (resource === 'endpoints' && action === 'output') {
        checkOptions(args, ['execution']);
        if (!identifier) {
          throw new CliError('INVALID_INPUT', 'Provide the endpoint slug.', [
            'servermon run endpoints output SLUG --execution LOG_ID',
          ]);
        }
        if (!args.values.execution?.trim()) {
          throw new CliError(
            'INVALID_INPUT',
            `Provide the execution log ID with --execution. Run servermon run endpoints logs ${identifier} to list executions.`,
            [`servermon run endpoints output ${identifier} --execution LOG_ID`]
          );
        }
      } else if (resource === 'endpoints' && action === 'delete') {
        checkOptions(args, ['yes']);
        if (!identifier) {
          throw new CliError('INVALID_INPUT', 'Provide the endpoint slug.', [
            'servermon run endpoints delete SLUG -y',
          ]);
        }
        if (!args.values.yes) {
          throw new CliError('INVALID_INPUT', 'Confirm with -y or --yes.', [
            `servermon run endpoints delete ${identifier} -y`,
          ]);
        }
      } else if (
        (resource === 'script-runner.scripts' && ['start', 'delete'].includes(action)) ||
        (resource === 'script-runner.runs' && action === 'rerun') ||
        (resource === 'script-runner.schedules' && action === 'delete')
      ) {
        checkOptions(args, ['yes']);
        const idPlaceholder =
          resource === 'script-runner.scripts' && action === 'start'
            ? 'SCRIPTID'
            : resource === 'script-runner.runs' && action === 'rerun'
              ? 'RERUNOF'
              : 'ID';
        const missingIdMessage =
          resource === 'script-runner.runs' ? 'Provide the run ID.' : 'Provide the script ID.';
        if (!identifier) {
          throw new CliError('INVALID_INPUT', missingIdMessage, [
            `servermon run ${resource} ${action} ${idPlaceholder} -y`,
          ]);
        }
        if (!args.values.yes) {
          throw new CliError('INVALID_INPUT', 'Confirm with -y or --yes.', [
            `servermon run ${resource} ${action} ${identifier} -y`,
          ]);
        }
      } else if (resource === 'apps' && ['deploy', 'rollback', 'delete'].includes(action)) {
        checkOptions(args, action === 'rollback' ? ['yes', 'release'] : ['yes']);
        if (!identifier) {
          throw new CliError('INVALID_INPUT', 'Provide the app slug.', [
            action === 'rollback'
              ? 'servermon run apps rollback SLUG --release RELEASE_ID -y'
              : `servermon run apps ${action} SLUG -y`,
          ]);
        }
        const releaseId = args.values.release?.trim();
        if (action === 'rollback' && !releaseId) {
          throw new CliError(
            'INVALID_INPUT',
            `Provide the target release ID with --release. Run servermon get apps ${identifier} to list releases.`,
            [`servermon run apps rollback ${identifier} --release RELEASE_ID -y`]
          );
        }
        if (!args.values.yes) {
          const suggestion =
            action === 'rollback'
              ? `servermon run apps rollback ${identifier} --release ${releaseId} -y`
              : `servermon run apps ${action} ${identifier} -y`;
          throw new CliError('INVALID_INPUT', 'Confirm with -y or --yes.', [suggestion]);
        }
      } else {
        checkOptions(args, action === 'list' ? ['input', 'filter', 'limit', 'cursor'] : ['input']);
      }
      const input = await buildCliInput(args, resource, action, identifier);
      const endpointAction =
        command === 'update' &&
        resource === 'script-runner.scripts' &&
        typeof input === 'object' &&
        input !== null &&
        hasScriptEditFields(input)
          ? 'edit'
          : action;
      const credentials = await resolveCredentials(args.values.context);
      return cliRequest(credentials, '/resources/' + resource + '/' + endpointAction, input);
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
    if ((argv.includes('--version') && !argv.includes('create')) || argv.includes('-V')) {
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
    if (args.positionals[0] === 'terminal') {
      if (machine || !process.stdin.isTTY || !process.stdout.isTTY || process.env.TERM === 'dumb') {
        throw new CliError(
          'INVALID_INPUT',
          'An interactive terminal is required. Remove --format json and run without pipes.'
        );
      }
      const { openTerminal } = await import('./interactive-terminal.js');
      return await openTerminal(await resolveCredentials(args.values.context), args.values.node);
    }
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
        { ...credentials, databaseNode: args.values.node },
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
    } else if (isScriptSourceRequest(args)) {
      const { source } = z.object({ source: z.string() }).parse(result.data);
      const output = escapeMultilineText(source, { preserveTabs: true });
      process.stdout.write(output.endsWith('\n') ? output : output + '\n');
    } else if (
      args.positionals[0] === 'updates' ||
      (args.positionals[0] === 'run' && args.positionals[1] === 'servermon.updates')
    ) {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderUpdatesHuman(args, result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (
      ['run', 'list', 'get', 'create', 'update'].includes(args.positionals[0]) &&
      (args.positionals[1] === 'ai-runner' || args.positionals[1]?.startsWith('ai-runner.'))
    ) {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderAiRunnerHuman(args, result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (args.positionals[0] === 'auth' && args.positionals[1] === 'status') {
      process.stdout.write(renderAuthStatusHuman(result.data));
    } else if (args.positionals[0] === 'list' && args.positionals[1] === 'crons') {
      process.stdout.write(renderCronsSnapshotHuman(result.data));
    } else if (args.positionals[0] === 'get' && args.positionals[1] === 'crons') {
      process.stdout.write(renderCronJobHuman(result.data));
    } else if (
      ['create', 'update'].includes(args.positionals[0]) &&
      args.positionals[1] === 'crons'
    ) {
      process.stdout.write(renderCronMutationHuman(result.data));
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'crons' &&
      args.positionals[2] === 'delete'
    ) {
      process.stdout.write(renderCronMutationHuman(result.data));
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'crons' &&
      args.positionals[2] === 'start'
    ) {
      process.stdout.write(renderCronRunStatusHuman(result.data));
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'crons' &&
      args.positionals[2] === 'runs'
    ) {
      process.stdout.write(renderCronRunsHuman(result.data, args.positionals[3]));
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'system' &&
      args.positionals[2] === 'reboot'
    ) {
      process.stdout.write(renderSystemRebootHuman(result.data));
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'script-runner' &&
      args.positionals[2] === 'status'
    ) {
      process.stdout.write(renderScriptRunnerStatusHuman(result.data));
    } else if (args.positionals[0] === 'list' && args.positionals[1] === 'script-runner.scripts') {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderScriptListHuman(result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (
      (args.positionals[0] === 'get' || args.positionals[0] === 'create') &&
      args.positionals[1] === 'script-runner.scripts'
    ) {
      process.stdout.write(renderScriptDetailHuman(result.data));
    } else if (
      args.positionals[1] === 'script-runner.scripts' &&
      (args.positionals[0] === 'update' ||
        (args.positionals[0] === 'run' && ['edit', 'delete'].includes(args.positionals[2])))
    ) {
      process.stdout.write(renderScriptMutationHuman(result.data));
    } else if (args.positionals[0] === 'list' && args.positionals[1] === 'script-runner.runs') {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderScriptRunListHuman(result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (args.positionals[0] === 'get' && args.positionals[1] === 'script-runner.runs') {
      process.stdout.write(renderScriptRunDetailHuman(result.data));
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'script-runner.runs' &&
      args.positionals[2] === 'stop'
    ) {
      process.stdout.write(renderScriptRunStopHuman(result.data));
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'script-runner.runs' &&
      args.positionals[2] === 'output'
    ) {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderScriptRunOutputHuman(result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (
      args.positionals[0] === 'run' &&
      ((args.positionals[1] === 'script-runner.scripts' && args.positionals[2] === 'start') ||
        (args.positionals[1] === 'script-runner.runs' && args.positionals[2] === 'rerun'))
    ) {
      process.stdout.write(renderScriptRunLaunchHuman(result.data));
    } else if (
      (args.positionals[0] === 'run' &&
        args.positionals[1] === 'script-runner.scripts' &&
        args.positionals[2] === 'schedule') ||
      (args.positionals[0] === 'update' && args.positionals[1] === 'script-runner.schedules')
    ) {
      process.stdout.write(renderScriptScheduleHuman(result.data));
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'script-runner.schedules' &&
      args.positionals[2] === 'delete'
    ) {
      process.stdout.write(renderScriptScheduleDeleteHuman(result.data));
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'endpoints' &&
      args.positionals[2] === 'logs'
    ) {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderEndpointLogsHuman(result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'endpoints' &&
      args.positionals[2] === 'output'
    ) {
      process.stdout.write(renderEndpointOutputHuman(result.data));
    } else if (
      args.positionals[0] === 'run' &&
      args.positionals[1] === 'endpoints' &&
      args.positionals[2] === 'delete'
    ) {
      process.stdout.write(renderEndpointDeleteHuman(result.data));
    } else if (
      args.positionals[1] === 'endpoints' &&
      (['list', 'get', 'create', 'update'].includes(args.positionals[0]) ||
        (args.positionals[0] === 'run' &&
          ['enable', 'disable', 'duplicate'].includes(args.positionals[2])))
    ) {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderEndpointSummaryHuman(result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (args.positionals[0] === 'list' && args.positionals[1] === 'apps') {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderAppListHuman(result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (args.positionals[0] === 'get' && args.positionals[1] === 'apps') {
      process.stdout.write(renderAppDetailHuman(result.data));
    } else if (args.positionals[0] === 'list' && args.positionals[1] === 'python-environments') {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderPythonEnvironmentsListHuman(result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (args.positionals[0] === 'get' && args.positionals[1] === 'python-environments') {
      process.stdout.write(renderPythonEnvironmentDetailHuman(result.data));
    } else if (
      (args.positionals[0] === 'run' &&
        args.positionals[1] === 'apps' &&
        ['deploy', 'rollback', 'delete'].includes(args.positionals[2])) ||
      (args.positionals[0] === 'get' && args.positionals[1] === 'apps.operations')
    ) {
      process.stdout.write(renderAppOperationHuman(result.data));
    } else if (args.positionals[0] === 'list' && args.positionals[1] === 'databases') {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderDatabaseListHuman(result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (
      (args.positionals[0] === 'get' && args.positionals[1] === 'databases') ||
      (args.positionals[0] === 'create' && args.positionals[1] === 'databases' && args.values.wait)
    ) {
      process.stdout.write(renderDatabaseDetailHuman(result.data, args.values.caFile));
    } else if (args.positionals[0] === 'run' && args.positionals[1] === 'databases') {
      process.stdout.write(renderDatabaseJobHuman(result.data));
    } else if (args.positionals[0] === 'list' && args.positionals[1] === 'databases.backups') {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderDatabaseBackupsListHuman(result.data) +
          (cursor ? '\nNext cursor: ' + escapeText(cursor) + '\n' : '')
      );
    } else if (args.positionals[0] === 'list' && args.positionals[1] === 'databases.endpoints') {
      const cursor =
        'nextCursor' in result.meta && typeof result.meta.nextCursor === 'string'
          ? result.meta.nextCursor
          : null;
      process.stdout.write(
        renderDatabaseEndpointsListHuman(result.data) +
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
