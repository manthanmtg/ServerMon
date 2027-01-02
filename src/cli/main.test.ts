/** @vitest-environment node */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { version as packageVersion } from '../../package.json';
import { buildCliBundle } from '../../scripts/cli/build-cli-bundle';

let suiteDir: string;
let config: string;
const servers: Server[] = [];
const token = 'servermon_pat_' + 'b'.repeat(43);

async function instance(
  name: string,
  expectedToken: string,
  reply?: (url: string | undefined, input: unknown) => unknown
) {
  const server = createServer((req, res) => {
    let input = '';
    req.on('data', (chunk) => (input += chunk));
    req.on('end', () => {
      const success = req.headers.authorization === 'Bearer ' + expectedToken;
      res.statusCode = success ? 200 : 401;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          success,
          ...(success
            ? {
                data: reply
                  ? reply(req.url, input ? JSON.parse(input) : null)
                  : { name, input: input ? JSON.parse(input) : null },
              }
            : { error: { code: 'INVALID_TOKEN', message: 'Invalid token' } }),
          meta: { apiVersion: 1, requestId: 'test' },
        })
      );
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address');
  return 'http://127.0.0.1:' + address.port;
}

function cli(args: string[], stdin = '', env: Partial<NodeJS.ProcessEnv> = {}) {
  return new Promise<{ exit: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    // Only update-self needs to detect the source launcher. All other commands
    // run the current sources bundled once, without starting tsx for every call.
    const source = args[0] === 'update-self';
    const command = source ? './scripts/servermon' : process.execPath;
    const argv = source ? args : [join(suiteDir, 'cli.mjs'), ...args];
    const child = spawn(command, argv, {
      env: {
        NODE_ENV: 'test',
        PATH: process.env.PATH,
        HOME: config,
        NODE_COMPILE_CACHE: join(suiteDir, 'cache'),
        XDG_CONFIG_HOME: config,
        ...env,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    child.stdin.on('error', reject);
    child.on('error', reject);
    child.on('close', (exit) => resolve({ exit, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

beforeAll(async () => {
  suiteDir = await mkdtemp(join(tmpdir(), 'servermon-cli-'));
  await buildCliBundle(join(suiteDir, 'cli.mjs'));
});
afterAll(async () => {
  await rm(suiteDir, { recursive: true, force: true });
});
beforeEach(async () => {
  config = await mkdtemp(join(suiteDir, 'home-'));
});
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done())))
  );
  await rm(config, { recursive: true, force: true });
});

describe('servermon executable', { timeout: 30_000 }, () => {
  it('sends database credentials only in JSON and scopes endpoint changes to the selected node', async () => {
    const received: unknown[] = [];
    const server = await instance('hub', token, (url, body) => {
      received.push({ url, body });
      return { id: 'db' };
    });
    const env = { SERVERMON_SERVER: server, SERVERMON_TOKEN: token };
    const password = 'test-private-value';
    const create = await cli(
      [
        'create',
        'databases',
        '--node',
        'fleet-01',
        '--engine',
        'postgres',
        '--version',
        '17',
        '--name',
        'orders',
        '--data-root',
        '/data/',
        '--input',
        '-',
      ],
      JSON.stringify({ password }),
      env
    );
    expect(create.exit, create.stderr).toBe(0);
    expect(create.stdout + create.stderr).not.toContain(password);
    const publish = [
      'run',
      'databases',
      'publish',
      'orders',
      '--node',
      'fleet-01',
      '--hostname',
      'db.example.com',
      '--port',
      '15432',
      '--allow',
      '192.0.2.1/32',
      '--allow',
      '192.0.2.2/32',
    ];
    publish.push('--manage-firewall');
    const missingConfirm = await cli(publish, '', env);
    expect(missingConfirm.exit).toBe(2);
    expect(JSON.parse(missingConfirm.stderr).error.fields[0]).toContain(
      'servermon run databases publish ID'
    );
    expect(JSON.parse(missingConfirm.stderr).error.fields[0]).toContain('--yes');
    expect((await cli([...publish, '--yes'], '', env)).exit).toBe(0);
    expect(received).toEqual([
      {
        url: '/api/cli/v1/resources/databases/create',
        body: {
          node: 'fleet-01',
          engine: 'postgres',
          name: 'orders',
          version: '17',
          dataRoot: '/data',
          password,
        },
      },
      {
        url: '/api/cli/v1/resources/databases/publish',
        body: {
          node: 'fleet-01',
          id: 'orders',
          hostname: 'db.example.com',
          port: 15432,
          manageFirewall: true,
          allow: ['192.0.2.1/32', '192.0.2.2/32'],
          confirm: true,
        },
      },
    ]);
  });
  it('requires confirmation to publish on creation and tracks setup through the listening endpoint', async () => {
    const received: unknown[] = [];
    const server = await instance('hub', token, (url, body) => {
      if (url?.endsWith('/session')) return { permissions: ['read', 'write', 'execute'] };
      if (url?.endsWith('/get')) return { endpoint: { status: 'listening', port: 27017 } };
      received.push(body);
      return { id: 'db', nodeId: 'legion', setup: { stage: 'deploy' } };
    });
    const env = { SERVERMON_SERVER: server, SERVERMON_TOKEN: token };
    const args = [
      'create',
      'databases',
      '--name',
      'orders',
      '--engine',
      'mongo',
      '--node',
      'legion',
      '--hostname',
      'db.example.org',
      '--hub-port',
      '27017',
      '--manage-firewall',
      '--allow',
      'all',
      '--input',
      '-',
    ];
    const input = JSON.stringify({ password: 'temporary-input-only' });
    expect((await cli(args, input, env)).exit).toBe(2);
    const missingCreateConfirm = await cli([...args, '--publish'], input, env);
    expect(missingCreateConfirm.exit).toBe(2);
    expect(JSON.parse(missingCreateConfirm.stderr).error.fields[0]).toContain(
      'servermon create databases'
    );
    expect(JSON.parse(missingCreateConfirm.stderr).error.fields[0]).toContain('--yes');
    expect(missingCreateConfirm.stderr).not.toContain('temporary-input-only');
    const result = await cli([...args, '--publish', '--yes', '--wait'], input, env);
    expect(result.exit, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).data.endpoint.status).toBe('listening');
    expect(received).toEqual([
      expect.objectContaining({
        node: 'legion',
        hostname: 'db.example.org',
        hubPort: 27017,
        manageFirewall: true,
        allow: ['all'],
        confirm: true,
        publish: true,
      }),
    ]);
    expect(result.stdout + result.stderr).not.toContain('temporary-input-only');
  });
  it('checks gateway ports and requires all-client access to be the only allow option', async () => {
    const sent: unknown[] = [];
    const server = await instance('hub', token, (_, body) => {
      sent.push(body);
      return {};
    });
    const env = { SERVERMON_SERVER: server, SERVERMON_TOKEN: token };
    const args = [
      'run',
      'databases',
      'publish',
      'orders',
      '--hostname',
      'db.example.org',
      '--allow',
      'all',
    ];
    expect((await cli([...args, '--yes', '--allow', '192.0.2.1/32'], '', env)).exit).toBe(2);
    expect((await cli(args, '', env)).exit).toBe(2);
    expect(
      (
        await cli(
          ['run', 'databases', 'gateway-port', 'orders', '--node', 'legion', '--port', '15432'],
          '',
          env
        )
      ).exit
    ).toBe(0);
    expect((await cli([...args, '--yes'], '', env)).exit).toBe(0);
    const apply = [
      'run',
      'databases',
      'open-firewall',
      'orders',
      '--port',
      '27017',
      '--allow',
      'all',
    ];
    expect((await cli(apply, '', env)).exit).toBe(2);
    expect((await cli([...apply, '--yes'], '', env)).exit).toBe(0);
    expect(sent).toEqual([
      { id: 'orders', node: 'legion', port: 15432 },
      { id: 'orders', hostname: 'db.example.org', node: 'hub', allow: ['all'], confirm: true },
      { id: 'orders', node: 'hub', port: 27017, allow: ['all'], confirm: true },
    ]);
  });
  it('rejects secret flags, mixed targets, unsafe waits and missing database inputs before dispatch', async () => {
    const password = 'test-private-value';
    for (const args of [
      ['create', 'databases', '--password=' + password],
      ['create', 'databases', '--engine', 'postgres', '--name', 'orders'],
      ['run', 'databases', 'deploy', 'orders', '--yes', '--input', '-', '--node', 'worker'],
      ['run', 'databases', 'purge', 'orders', '--yes', '--wait', '--confirm-name', 'orders'],
      [
        'run',
        'databases',
        'publish',
        'orders',
        '--yes',
        '--hostname',
        'db.example.com',
        '--port',
        '15432',
      ],
    ]) {
      const result = await cli(args, JSON.stringify({ node: 'hub' }));
      expect(result.exit, args[0]).toBe(2);
      expect(result.stderr).not.toContain(password);
    }
  });
  it('suggests database resources, actions and flags before authentication', async () => {
    for (const [args, match] of [
      [['list', 'databass'], 'list databases'],
      [['run', 'databases', 'gateway-prt'], 'gateway-port'],
      [['run', 'databases', 'open-firewal'], 'open-firewall'],
      [['run', 'databases', 'publish', 'db', '--manage-firewal'], '--manage-firewall'],
      [['run', 'databases', 'renew-certificte'], 'renew-certificate'],
      [['run', 'fleet.nodes', 'enable-databse-hosting'], 'enable-database-hosting'],
      [['run', 'databases', 'configure-srv', 'db', '--srrv'], '--srv'],
      [['get', 'databases', 'db', '--service-fle'], '--service-file'],
      [['create', 'databases', '--publsh'], '--publish'],
      [['create', 'databases', '--hub-prt'], '--hub-port'],
      [['create', 'databases', '--engne'], '--engine'],
      [['create', 'databases', '--data-rot'], '--data-root'],
    ] as const) {
      const result = await cli([...args]);
      expect(JSON.parse(result.stderr).error.fields.join(' ')).toContain(match);
    }
  });
  it('publishes with automatic allocation, configures DNS and exports a safe service file', async () => {
    const sent: unknown[] = [];
    let trusted = false;
    const server = await instance('hub', token, (_, body) => {
      sent.push(body);
      return {
        templateId: 'postgres',
        sslMode: 'require',
        username: 'orders_app',
        databaseName: 'orders',
        endpoint: {
          host: 'db.example.org',
          port: 15432,
          tlsMode: trusted ? 'letsencrypt' : undefined,
        },
      };
    });
    const env = { SERVERMON_SERVER: server, SERVERMON_TOKEN: token };
    expect(
      (
        await cli(
          [
            'run',
            'databases',
            'publish',
            'db',
            '--hostname',
            'db.example.org',
            '--allow',
            '192.0.2.2/32',
            '--srv',
            'manual',
            '--tls-mode',
            'letsencrypt',
            '--yes',
          ],
          '',
          env
        )
      ).exit
    ).toBe(0);
    expect(sent[0]).toMatchObject({ id: 'db', srv: 'manual', tlsMode: 'letsencrypt' });
    expect(sent[0]).not.toHaveProperty('port');
    expect(
      (
        await cli(
          ['run', 'databases', 'configure-srv', 'db', '--srv', 'cloudflare', '--yes'],
          '',
          env
        )
      ).exit
    ).toBe(0);
    expect(sent[1]).toMatchObject({ id: 'db', srv: 'cloudflare' });
    const file = join(config, 'pg_service.conf');
    const get = ['get', 'databases', 'db', '--service-file', file];
    expect((await cli(get, '', env)).exit).toBe(0);
    expect(await readFile(file, 'utf8')).toEqual(
      '[servermon]\nhost=db.example.org\nport=15432\ndbname=orders\nuser=orders_app\nsslmode=verify-full\nsslrootcert=ca.crt\n'
    );
    expect((await cli(get, '', env)).exit).not.toBe(0);
    trusted = true;
    const systemFile = join(config, 'pg_public.conf');
    expect((await cli([...get.slice(0, -1), systemFile], '', env)).exit).toBe(0);
    const profile = await readFile(systemFile, 'utf8');
    expect(profile).toContain('sslmode=verify-full\nsslrootcert=system\nchannel_binding=disable');
    expect(profile).not.toContain('ca.crt');
  });
  it('tracks enrollment generations and refuses to report a superseded job as successful', async () => {
    const operationId = '26c07a77-108f-48e2-8f6f-0335db88a6e0';
    const server = await instance('hub', token, (url) => {
      if (url?.endsWith('/session')) return { permissions: ['read', 'execute'] };
      if (url?.endsWith('/deploy')) return { operationId, id: 'orders', nodeId: 'hub' };
      if (url?.endsWith('/get'))
        return {
          operation: {
            id: '54b73431-4836-46bc-8021-dd32e1283eee',
            state: 'succeeded',
            stage: 'done',
          },
        };
      return {
        generation: operationId,
        phase: url?.endsWith('/database-hosting') ? 'ready' : 'pending',
      };
    });
    const env = { SERVERMON_SERVER: server, SERVERMON_TOKEN: token };
    const ready = await cli(
      ['run', 'fleet.nodes', 'enable-database-hosting', 'worker', '-y', '--wait'],
      '',
      env
    );
    expect(JSON.parse(ready.stdout).data.phase).toBe('ready');
    const changed = await cli(['run', 'databases', 'deploy', 'orders', '-y', '--wait'], '', env);
    expect(changed.exit).toBe(6);
    expect(changed.stderr).toContain(operationId);
  });
  it('lists saved contexts with or without the list subcommand', async () => {
    const bare = await cli(['context', '--format=json']);
    expect(bare.exit).toBe(0);
    expect(JSON.parse(bare.stdout).data).toEqual([]);
    const listed = await cli(['context', 'list', '--format=json']);
    expect(listed.exit).toBe(0);
    expect(JSON.parse(listed.stdout).data).toEqual([]);
  });

  it('reports the client version in human and machine modes', async () => {
    const plain = await cli(['--version', '--format=table']);
    expect(plain.exit).toBe(0);
    expect(plain.stdout).toBe(packageVersion + '\n');
    const json = await cli(['--version', '--format=json']);
    expect(json.exit).toBe(0);
    expect(JSON.parse(json.stdout).data).toEqual({ version: packageVersion });
  });

  it('refuses update-self from a source checkout with an actionable error', async () => {
    const result = await cli(['update-self', '--format=json']);
    expect(result.exit).toBe(2);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr).error.message).toMatch(/source checkout/);
    const flagged = await cli(['update-self', '--check', '--format=json']);
    expect(flagged.exit).toBe(2);
    expect(JSON.parse(flagged.stderr).error.message).toMatch(/source checkout/);
  });

  it('registers the TUI and gives an actionable error when launched through a pipe', async () => {
    const help = await cli(['tui', '--help', '--format=json']);
    expect(help.exit).toBe(0);
    expect(JSON.parse(help.stdout).data.help).toContain('Usage: servermon tui');
    const piped = await cli(['--context', 'prod', 'tui']);
    expect(piped.exit).toBe(2);
    expect(piped.stdout).toBe('');
    expect(JSON.parse(piped.stderr).error.message).toMatch(/interactive terminal/i);
  });

  it('documents shell targets, rejects pipes and suggests terminal commands and flags', async () => {
    const help = await cli(['terminal', '--help', '--format=json']);
    expect(JSON.parse(help.stdout).data.help).toContain('--node');
    const piped = await cli(['--context', 'prod', 'terminal', '--node', 'web-01']);
    expect(piped.exit).toBe(2);
    expect(JSON.parse(piped.stderr).error.message).toMatch(/interactive terminal/i);
    const typo = await cli(['terminla']);
    expect(JSON.parse(typo.stderr).error.fields).toContain('servermon terminal');
    const flag = await cli(['terminal', '--nide', 'web-01']);
    expect(flag.stderr).toContain('--node');
  });

  it('generates command-specific help and preserves JSON help and errors', async () => {
    const help = await cli(['auth', 'login', '--help', '--format=json']);
    expect(help.exit).toBe(0);
    expect(help.stderr).toBe('');
    const text = JSON.parse(help.stdout).data.help;
    expect(text).toContain('Usage: servermon auth login');
    expect(text).toContain('--token-stdin');
    expect(text).toContain('--browser');
    expect(text).toContain('--device');
    expect(text).not.toContain('fleet.nodes');

    const conflict = await cli([
      'auth',
      'login',
      '--browser',
      '--device',
      '--server',
      'https://servermon.example',
      '--format=json',
    ]);
    expect(conflict.exit).toBe(2);
    expect(JSON.parse(conflict.stderr).error.message).toMatch(/only one/i);

    const browserPiped = await cli([
      'auth',
      'login',
      '--browser',
      '--server',
      'https://servermon.example',
    ]);
    expect(browserPiped.exit).toBe(2);
    expect(JSON.parse(browserPiped.stderr).error.message).toMatch(/interactive/i);

    const devicePiped = await cli([
      'auth',
      'login',
      '--device',
      '--server',
      'https://servermon.example',
    ]);
    expect(devicePiped.exit).toBe(2);
    expect(JSON.parse(devicePiped.stderr).error.message).toMatch(/interactive/i);

    const invalid = await cli(['get', 'fleet.nodes', 'web', '--filter', 'status', 'online']);
    expect(invalid.exit).toBe(2);
    expect(invalid.stdout).toBe('');
    expect(JSON.parse(invalid.stderr).error.code).toBe('INVALID_INPUT');
  });

  it('suggests valid commands for bare action names and misspelled CLI commands', async () => {
    const reboot = await cli(['reboot', '--format=table']);
    expect(reboot.exit).toBe(2);
    expect(reboot.stdout).toBe('');
    expect(reboot.stderr).toContain('Try: servermon run system reboot -y');

    const rebootWithFlag = await cli(['reboot', '-y', '--format=table']);
    expect(rebootWithFlag.exit).toBe(2);
    expect(rebootWithFlag.stdout).toBe('');
    expect(rebootWithFlag.stderr).toContain('Try: servermon run system reboot -y');

    const restart = await cli(['restart', '--format=json']);
    expect(restart.exit).toBe(2);
    expect(JSON.parse(restart.stderr).error.fields).toContain('servermon run system reboot -y');

    const machine = await cli(['reboot', '--format=json']);
    expect(machine.exit).toBe(2);
    const error = JSON.parse(machine.stderr).error;
    expect(error.fields).toContain('servermon run system reboot -y');

    const typo = await cli(['moduls', '--format=table']);
    expect(typo.exit).toBe(2);
    expect(typo.stderr).toContain('Try: servermon modules');

    const unknown = await cli(['quux', '--format=table']);
    expect(unknown.exit).toBe(2);
    expect(unknown.stderr).toContain('servermon --help');

    const deploy = await cli(['deploy', '--format=table']);
    expect(deploy.exit).toBe(2);
    expect(deploy.stderr).toContain('servermon run apps deploy SLUG -y');

    const actionTypo = await cli(['run', 'system', 'reboto', '--format=json']);
    expect(actionTypo.exit).toBe(2);
    expect(JSON.parse(actionTypo.stderr).error.fields).toContain('servermon run system reboot -y');

    const resourceTypo = await cli(['list', 'fleet.nodez', '--format=json']);
    expect(resourceTypo.exit).toBe(2);
    expect(JSON.parse(resourceTypo.stderr).error.fields).toContain('servermon list fleet.nodes');

    const nestedTypo = await cli(['auth', 'logn', '--format=table']);
    expect(nestedTypo.exit).toBe(2);
    expect(nestedTypo.stderr).toContain('servermon auth login');
  });

  it('suggests top fuzzy matches for cross-command typos, nested subcommands, resources, and options', async () => {
    const updateStart = await cli(['update', 'start', '--format=json']);
    expect(updateStart.exit).toBe(2);
    const updateStartErr = JSON.parse(updateStart.stderr).error;
    expect(updateStartErr.code).toBe('RESOURCE_UNKNOWN');
    expect(updateStartErr.fields).toContain('servermon updates start TARGET -y');
    expect(updateStartErr.fields.length).toBeLessThanOrEqual(3);

    const updateStartYes = await cli(['update', 'start', '-y', '--format=table']);
    expect(updateStartYes.exit).toBe(2);
    expect(updateStartYes.stderr).toContain('Try: servermon updates start TARGET -y');

    const deepSubcmdTypo = await cli(['updates', 'schedule', 'enabl', '--format=json']);
    expect(deepSubcmdTypo.exit).toBe(2);
    const deepFields = JSON.parse(deepSubcmdTypo.stderr).error.fields;
    expect(deepFields.length).toBeGreaterThanOrEqual(1);
    expect(deepFields.length).toBeLessThanOrEqual(3);
    expect(deepFields.some((f: string) => f.startsWith('servermon updates schedule '))).toBe(true);

    const partialResource = await cli(['list', 'node', '--format=json']);
    expect(partialResource.exit).toBe(2);
    expect(JSON.parse(partialResource.stderr).error.fields).toContain('servermon list fleet.nodes');

    const describePartial = await cli(['describe', 'ai', '--format=json']);
    expect(describePartial.exit).toBe(2);
    const describeFields = JSON.parse(describePartial.stderr).error.fields;
    expect(describeFields.some((f: string) => f.startsWith('servermon describe ai-runner'))).toBe(
      true
    );

    const optionTypo = await cli(['list', 'fleet.nodes', '--limt', '10', '--format=table']);
    expect(optionTypo.exit).toBe(2);
    expect(optionTypo.stderr).toContain('--limit');
    expect(optionTypo.stderr).toContain('servermon list --help');

    const actionTypoWithFlag = await cli(['run', 'system', 'reboto', '-y', '--format=json']);
    expect(actionTypoWithFlag.exit).toBe(2);
    expect(JSON.parse(actionTypoWithFlag.stderr).error.fields).toContain(
      'servermon run system reboot -y'
    );

    const bareAiRunner = await cli(['ai-runner', '--format=json']);
    expect(bareAiRunner.exit).toBe(2);
    expect(JSON.parse(bareAiRunner.stderr).error.fields).toContain(
      'servermon run ai-runner status'
    );

    const listAiRunner = await cli(['list', 'ai-runner', '--format=json']);
    expect(listAiRunner.exit).toBe(2);
    expect(JSON.parse(listAiRunner.stderr).error).toMatchObject({
      code: 'ACTION_UNKNOWN',
      fields: ['servermon run ai-runner status'],
    });

    const aiRunnerExtra = await cli(['run', 'ai-runner', 'status', 'extra', '--format=table']);
    expect(aiRunnerExtra.exit).toBe(2);
    expect(aiRunnerExtra.stderr).toContain('Try: servermon run ai-runner status');
  });

  it('shows the expected usage when a command is missing required arguments', async () => {
    const list = await cli(['list', '--format=table']);
    expect(list.exit).toBe(2);
    expect(list.stderr).toContain('Usage: servermon list RESOURCE');

    const update = await cli(['update', '--format=table']);
    expect(update.exit).toBe(2);
    expect(update.stderr).toContain(
      'Usage: servermon update RESOURCE [ID] [OPTIONS] (see servermon update --help)'
    );

    const run = await cli(['run', 'system', '--format=json']);
    expect(run.exit).toBe(2);
    expect(JSON.parse(run.stderr).error.message).toContain(
      'Usage: servermon run RESOURCE ACTION [ID]'
    );
  });

  it('points invalid options to help for the selected command', async () => {
    const result = await cli([
      '--context',
      'prod',
      'list',
      'fleet.nodes',
      '--wat',
      '--format=table',
    ]);
    expect(result.exit).toBe(2);
    expect(result.stderr).toContain('servermon list --help');
  });

  it('confirms AI Runner JSON launch and supports positional updates and output cursors', async () => {
    const origin = await instance('ai-runner-test', token);
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const id = 'a'.repeat(24);
    const launch = JSON.stringify({ content: 'Run tests', workspaceId: id, agentProfileId: id });
    expect((await cli(['run', 'ai-runner.runs', 'start', '--input', '-'], launch, env)).exit).toBe(
      2
    );
    const started = await cli(
      ['run', 'ai-runner.runs', 'start', '--input', '-', '-y'],
      launch,
      env
    );
    expect(started.exit, started.stderr).toBe(0);
    expect(JSON.parse(started.stdout).data.input).toMatchObject({
      confirm: true,
      content: 'Run tests',
      workspaceId: id,
      agentProfileId: id,
    });
    const update = await cli(
      ['update', 'ai-runner.prompts', id, '--input', '-'],
      '{"name":"Tests"}',
      env
    );
    expect(update.exit, update.stderr).toBe(0);
    expect(JSON.parse(update.stdout).data.input).toMatchObject({ id, name: 'Tests' });
    const output = await cli(
      ['run', 'ai-runner.runs', 'output', id, '--stream', 'stderr', '--cursor', 'abc'],
      '',
      env
    );
    expect(output.exit, output.stderr).toBe(0);
    expect(JSON.parse(output.stdout).data.input).toEqual({ id, stream: 'stderr', cursor: 'abc' });

    const missingPreviewInput = await cli(['run', 'ai-runner.bundle', 'preview'], '', env);
    expect(missingPreviewInput.exit).toBe(2);
    expect(JSON.parse(missingPreviewInput.stderr).error.fields).toContain(
      'servermon run ai-runner.bundle preview --input FILE'
    );
  });

  it('renders ai-runner.bundle preview cleanly in table mode while keeping json intact', async () => {
    const payload = {
      valid: true,
      resources: {
        settings: { incoming: 0, conflicts: 0 },
        profiles: { incoming: 1, conflicts: 0 },
        workspaces: { incoming: 0, conflicts: 0 },
        prompts: { incoming: 0, conflicts: 0 },
        promptTemplates: { incoming: 0, conflicts: 0 },
        schedules: { incoming: 0, conflicts: 0 },
      },
      conflicts: [],
      missingReferences: [],
    };
    const origin = await instance('ai-runner-preview', token, () => payload);
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const input = JSON.stringify({
      bundle: {
        kind: 'servermon.ai-runner.bundle',
        version: 1,
        exportedAt: '2026-01-01T00:00:00.000Z',
        resources: { profiles: [] },
      },
      selectedResources: ['profiles'],
    });

    const table = await cli(
      ['run', 'ai-runner.bundle', 'preview', '--input', '-', '--format=table'],
      input,
      env
    );
    expect(table.exit, table.stderr).toBe(0);
    expect(table.stdout).toContain('Ready to import');
    expect(table.stdout).toContain('Profiles');
    expect(table.stdout).toContain('Conflicts: None');

    const json = await cli(
      ['run', 'ai-runner.bundle', 'preview', '--input', '-', '--format=json'],
      input,
      env
    );
    expect(json.exit, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout).data).toEqual(payload);
  });

  it('waits for AI Runner completion and follows output through its resume cursor', async () => {
    const id = 'a'.repeat(24);
    let polls = 0;
    const requests: unknown[] = [];
    const origin = await instance('ai-runner-smoke', token, (url, input) => {
      requests.push(input);
      if (url?.endsWith('/get')) return { _id: id, status: ++polls === 1 ? 'queued' : 'completed' };
      return requests.length === 3
        ? { status: 'running', text: 'first\n', resumeCursor: 'next' }
        : { status: 'completed', text: 'second\n', resumeCursor: 'done' };
    });
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const result = await cli(['run', 'ai-runner.runs', 'wait', id, '--timeout', '3'], '', env);
    expect(result.exit, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).data).toEqual({
      _id: id,
      status: 'completed',
      timedOut: false,
    });
    const followed = await cli(
      ['run', 'ai-runner.runs', 'output', id, '--follow', '--timeout', '3'],
      '',
      env
    );
    expect(followed.exit, followed.stderr).toBe(0);
    expect(
      followed.stdout
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).data.text)
    ).toEqual(['first\n', 'second\n']);
    expect(requests).toEqual([
      { id },
      { id },
      { id, stream: 'combined' },
      { id, stream: 'combined', cursor: 'next' },
    ]);
  });

  it('discovers AI Runner wait and shows how to start an inline task', async () => {
    const origin = await instance('ai-runner-discovery', token, () => ({
      resources: [
        {
          name: 'ai-runner.runs',
          description: 'Runs',
          actions: [
            { name: 'get', scope: 'read', idField: 'id' },
            { name: 'start', scope: 'execute', confirmation: true },
          ],
        },
        {
          name: 'ai-runner.autoflows',
          description: 'AutoFlows',
          actions: [{ name: 'start', scope: 'execute', confirmation: true, idField: 'id' }],
        },
      ],
    }));
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const modules = await cli(['modules'], '', env);
    const resources = JSON.parse(modules.stdout).data;
    expect(resources[0].actions.map(({ name }: { name: string }) => name)).toContain('wait');
    expect(resources[1].actions.map(({ name }: { name: string }) => name)).not.toContain('wait');
    const wait = await cli(['describe', 'ai-runner.runs', 'wait'], '', env);
    expect(wait.exit, wait.stderr).toBe(0);
    expect(JSON.parse(wait.stdout).data).toMatchObject({
      scope: 'read',
      clientOnly: true,
      usage: 'servermon run ai-runner.runs wait ID [--timeout SECONDS]',
    });
    const start = await cli(['describe', 'ai-runner.runs', 'start'], '', env);
    expect(JSON.parse(start.stdout).data).toMatchObject({
      usage: 'servermon run ai-runner.runs start --input FILE -y',
      exampleInput: { content: 'Summarize the test results.' },
    });

    const typo = await cli(['describe', 'ai-runner.runs', 'strat'], '', env);
    expect(typo.exit).toBe(2);
    expect(JSON.parse(typo.stderr).error.fields).toContain(
      'servermon run ai-runner.runs start --input FILE -y'
    );
  });

  it('requires -y for system reboot and rejects confirmation on other commands', async () => {
    const rejected = await cli(['run', 'system', 'reboot', '--format', 'json']);
    expect(rejected.exit).toBe(2);
    const rejectedError = JSON.parse(rejected.stderr).error;
    expect(rejectedError.message).toMatch(/-y/);
    expect(rejectedError.fields).toEqual(['servermon run system reboot -y']);

    const rejectedTable = await cli(['run', 'system', 'reboot', '--format', 'table']);
    expect(rejectedTable.exit).toBe(2);
    expect(rejectedTable.stderr).toContain('Try: servermon run system reboot -y');

    const extraPositional = await cli(['run', 'system', 'reboot', 'extra', '-y', '--format=json']);
    expect(extraPositional.exit).toBe(2);
    const extraError = JSON.parse(extraPositional.stderr).error;
    expect(extraError.message).toContain('positional identifier');
    expect(extraError.fields).toEqual(['servermon run system reboot -y']);

    const input = await cli(['run', 'system', 'reboot', '--input', '-'], '{"confirm":true}');
    expect(input.exit).toBe(2);
    const other = await cli(['run', 'system', 'health', '-y']);
    expect(other.exit).toBe(2);

    let receivedInput: unknown;
    const origin = await instance('reboot-test', token, (url, body) => {
      receivedInput = body;
      return url?.endsWith('/resources/system/reboot') ? { status: 'simulated' } : body;
    });
    const approved = await cli(['run', 'system', 'reboot', '-y'], '', {
      SERVERMON_SERVER: origin,
      SERVERMON_TOKEN: token,
    });
    expect(approved.exit).toBe(0);
    expect(receivedInput).toEqual({ confirm: true });
    expect(JSON.parse(approved.stdout).data).toEqual({ status: 'simulated' });

    const approvedTable = await cli(['run', 'system', 'reboot', '-y', '--format=table'], '', {
      SERVERMON_SERVER: origin,
      SERVERMON_TOKEN: token,
    });
    expect(approvedTable.exit).toBe(0);
    expect(approvedTable.stdout).toContain('Simulated (development/test mode)');
  });

  it('requires -y for app operations and sends typed app input', async () => {
    const unconfirmed = await cli(['run', 'apps', 'deploy', 'web']);
    expect(unconfirmed.exit).toBe(2);
    expect(unconfirmed.stdout).toBe('');
    expect(JSON.parse(unconfirmed.stderr).error.message).toMatch(/-y/);
    const origin = await instance('apps-test', token);
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const deploy = await cli(['run', 'apps', 'deploy', 'web', '-y'], '', env);
    expect(deploy.exit).toBe(0);
    expect(JSON.parse(deploy.stdout).data.input).toEqual({ slug: 'web', confirm: true });
    const piped = await cli(['run', 'apps', 'deploy', 'web', '-y', '--input', '-'], '{}', env);
    expect(piped.exit).toBe(2);
    expect(JSON.parse(piped.stderr).error.code).toBe('INVALID_INPUT');
    const rollback = await cli(
      ['run', 'apps', 'rollback', 'web', '--release', '20261208-101500-abc123', '-y'],
      '',
      env
    );
    expect(rollback.exit).toBe(0);
    expect(JSON.parse(rollback.stdout).data.input).toEqual({
      slug: 'web',
      releaseId: '20261208-101500-abc123',
      confirm: true,
    });
    const removal = await cli(['run', 'apps', 'delete', 'web', '-y'], '', env);
    expect(removal.exit).toBe(0);
    expect(JSON.parse(removal.stdout).data.input).toEqual({ slug: 'web', confirm: true });
    const pollMissing = await cli(['get', 'apps.operations', '--format=json'], '', env);
    expect(pollMissing.exit).toBe(2);
    expect(JSON.parse(pollMissing.stderr).error.message).toContain('app operation ID');
    expect(JSON.parse(pollMissing.stderr).error.fields).toEqual([
      'servermon get apps.operations op_UUID',
      'servermon run apps deploy SLUG -y',
    ]);
    const opAlias = await cli(['operation', 'status', '--format=json'], '', env);
    expect(opAlias.exit).toBe(2);
    expect(JSON.parse(opAlias.stderr).error.fields).toContain('servermon get apps.operations ID');
    const poll = await cli(
      ['get', 'apps.operations', 'op_c16587f2-d387-4a94-a773-2d44ebe53827'],
      '',
      env
    );
    expect(poll.exit).toBe(0);
    expect(JSON.parse(poll.stdout).data.input).toEqual({
      id: 'op_c16587f2-d387-4a94-a773-2d44ebe53827',
    });
  });

  it('drives the endpoints module through the RWX contract', async () => {
    const origin = await instance('endpoints-test', token);
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const executionId = 'a1b2c3d4e5f6a1b2c3d4e5f6';
    const missing = await cli(['create', 'endpoints']);
    expect(missing.exit).toBe(2);
    expect(JSON.parse(missing.stderr).error.message).toMatch(/--input/);
    expect(JSON.parse(missing.stderr).error.fields).toEqual([
      'servermon create endpoints --input FILE',
      'servermon describe endpoints create --format json',
    ]);
    const missingGetSlug = await cli(['get', 'endpoints']);
    expect(missingGetSlug.exit).toBe(2);
    expect(JSON.parse(missingGetSlug.stderr).error.message).toBe('Provide the endpoint slug.');
    expect(JSON.parse(missingGetSlug.stderr).error.fields).toEqual([
      'servermon get endpoints SLUG',
      'servermon list endpoints',
    ]);
    const missingUpdateInput = await cli(['update', 'endpoints']);
    expect(missingUpdateInput.exit).toBe(2);
    expect(JSON.parse(missingUpdateInput.stderr).error.message).toMatch(/slug inside/);
    expect(JSON.parse(missingUpdateInput.stderr).error.fields).toContain(
      'servermon update endpoints --input FILE'
    );
    const updateWithPositional = await cli(['update', 'endpoints', 'web', '--input', '-'], '{}');
    expect(updateWithPositional.exit).toBe(2);
    expect(JSON.parse(updateWithPositional.stderr).error.message).toMatch(/slug inside/);
    expect(JSON.parse(updateWithPositional.stderr).error.fields).toContain(
      'servermon update endpoints --input FILE'
    );
    const badLogsFilter = await cli(['run', 'endpoints', 'logs', 'web', '--filter', 'bogus=1']);
    expect(badLogsFilter.exit).toBe(2);
    expect(JSON.parse(badLogsFilter.stderr).error.message).toContain(
      'servermon describe endpoints logs'
    );
    const created = await cli(
      ['create', 'endpoints', '--input', '-'],
      '{"name":"Web","method":"POST","endpointType":"script","scriptContent":"echo hi"}',
      env
    );
    expect(created.exit).toBe(0);
    expect(JSON.parse(created.stdout).data.input).toEqual({
      name: 'Web',
      method: 'POST',
      endpointType: 'script',
      scriptContent: 'echo hi',
    });
    const updated = await cli(
      ['update', 'endpoints', '--input', '-'],
      '{"slug":"web","timeout":5000}',
      env
    );
    expect(updated.exit).toBe(0);
    expect(JSON.parse(updated.stdout).data.input).toEqual({ slug: 'web', timeout: 5000 });
    for (const action of ['enable', 'disable', 'duplicate'] as const) {
      const result = await cli(['run', 'endpoints', action, 'web'], '', env);
      expect(result.exit).toBe(0);
      expect(JSON.parse(result.stdout).data.input).toEqual({ slug: 'web' });
    }
    const flagless = await cli(['run', 'endpoints', 'enable', 'web', '--limit', '2'], '', env);
    expect(flagless.exit).toBe(2);
    const missingSlug = await cli(['run', 'endpoints', 'logs'], '', env);
    expect(missingSlug.exit).toBe(2);
    expect(JSON.parse(missingSlug.stderr).error.fields).toContain(
      'servermon run endpoints logs SLUG'
    );
    const missingEnableSlug = await cli(['run', 'endpoints', 'enable'], '', env);
    expect(missingEnableSlug.exit).toBe(2);
    expect(JSON.parse(missingEnableSlug.stderr).error.fields).toContain(
      'servermon run endpoints enable SLUG'
    );
    const missingOutputSlug = await cli(['run', 'endpoints', 'output'], '', env);
    expect(missingOutputSlug.exit).toBe(2);
    expect(JSON.parse(missingOutputSlug.stderr).error.fields).toContain(
      'servermon run endpoints output SLUG --execution LOG_ID'
    );
    const missingExecution = await cli(['run', 'endpoints', 'output', 'web'], '', env);
    expect(missingExecution.exit).toBe(2);
    expect(JSON.parse(missingExecution.stderr).error.fields).toContain(
      'servermon run endpoints output web --execution LOG_ID'
    );
    const logs = await cli(
      [
        'run',
        'endpoints',
        'logs',
        'web',
        '--limit',
        '5',
        '--cursor',
        '10',
        '--filter',
        'status',
        'error',
      ],
      '',
      env
    );
    expect(logs.exit).toBe(0);
    expect(JSON.parse(logs.stdout).data.input).toEqual({
      slug: 'web',
      limit: 5,
      cursor: 10,
      status: 'error',
    });
    const output = await cli(
      ['run', 'endpoints', 'output', 'web', '--execution', executionId],
      '',
      env
    );
    expect(output.exit).toBe(0);
    expect(JSON.parse(output.stdout).data.input).toEqual({ slug: 'web', executionId });
    const unconfirmed = await cli(['run', 'endpoints', 'delete', 'web']);
    expect(unconfirmed.exit).toBe(2);
    expect(JSON.parse(unconfirmed.stderr).error.message).toMatch(/-y/);
    expect(JSON.parse(unconfirmed.stderr).error.fields).toContain(
      'servermon run endpoints delete web -y'
    );
    const missingDeleteSlug = await cli(['run', 'endpoints', 'delete']);
    expect(missingDeleteSlug.exit).toBe(2);
    expect(JSON.parse(missingDeleteSlug.stderr).error.fields).toContain(
      'servermon run endpoints delete SLUG -y'
    );
    const deleted = await cli(['run', 'endpoints', 'delete', 'web', '-y'], '', env);
    expect(deleted.exit).toBe(0);
    expect(JSON.parse(deleted.stdout).data.input).toEqual({ slug: 'web', confirm: true });
  });

  it('requires -y for script operations and sends typed script input', async () => {
    const scriptId = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const runId = 'c16587f2-d387-4a94-a773-2d44ebe53828';
    const missingId = await cli(['run', 'script-runner.scripts', 'start', '--format=table']);
    expect(missingId.exit).toBe(2);
    expect(missingId.stderr).toContain('Provide the script ID.');
    expect(missingId.stderr).toContain(
      'Try: servermon run script-runner.scripts start SCRIPTID -y'
    );
    const unconfirmed = await cli(['run', 'script-runner.scripts', 'start', scriptId]);
    expect(unconfirmed.exit).toBe(2);
    expect(JSON.parse(unconfirmed.stderr).error.message).toMatch(/-y/);
    expect(JSON.parse(unconfirmed.stderr).error.fields).toContain(
      `servermon run script-runner.scripts start ${scriptId} -y`
    );
    const origin = await instance('script-ops-test', token);
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const start = await cli(['run', 'script-runner.scripts', 'start', scriptId, '-y'], '', env);
    expect(start.exit).toBe(0);
    expect(JSON.parse(start.stdout).data.input).toEqual({ scriptId, confirm: true });
    const rerun = await cli(['run', 'script-runner.runs', 'rerun', runId, '-y'], '', env);
    expect(rerun.exit).toBe(0);
    expect(JSON.parse(rerun.stdout).data.input).toEqual({ rerunOf: runId, confirm: true });
    const scriptDelete = await cli(
      ['run', 'script-runner.scripts', 'delete', scriptId, '-y'],
      '',
      env
    );
    expect(scriptDelete.exit).toBe(0);
    expect(JSON.parse(scriptDelete.stdout).data.input).toEqual({ id: scriptId, confirm: true });
    const scheduleUpdate = await cli(
      ['update', 'script-runner.schedules', '--input', '-'],
      `{"id":"${scriptId}","enabled":true,"intervalMinutes":30}`,
      env
    );
    expect(scheduleUpdate.exit).toBe(0);
    expect(JSON.parse(scheduleUpdate.stdout).data.input).toEqual({
      id: scriptId,
      enabled: true,
      intervalMinutes: 30,
    });
    const scheduleUpdatePositional = await cli(
      ['update', 'script-runner.schedules', scriptId, '--input', '-'],
      '{"enabled":true,"intervalMinutes":60}',
      env
    );
    expect(scheduleUpdatePositional.exit).toBe(0);
    expect(JSON.parse(scheduleUpdatePositional.stdout).data.input).toEqual({
      id: scriptId,
      enabled: true,
      intervalMinutes: 60,
    });
    const scheduleDuplicateId = await cli(
      ['update', 'script-runner.schedules', scriptId, '--input', '-'],
      `{"id":"${scriptId}","enabled":true,"intervalMinutes":60}`,
      env
    );
    expect(scheduleDuplicateId.exit).toBe(2);
    expect(JSON.parse(scheduleDuplicateId.stderr).error.message).toContain(
      'Supply the identifier only once.'
    );
    const scheduleMissingInput = await cli(
      ['update', 'script-runner.schedules', scriptId],
      '',
      env
    );
    expect(scheduleMissingInput.exit).toBe(2);
    expect(JSON.parse(scheduleMissingInput.stderr).error.fields).toContain(
      `servermon update script-runner.schedules ${scriptId} --input FILE`
    );
    const scheduleDelete = await cli(
      ['run', 'script-runner.schedules', 'delete', scriptId, '-y'],
      '',
      env
    );
    expect(scheduleDelete.exit).toBe(0);
    expect(JSON.parse(scheduleDelete.stdout).data.input).toEqual({ id: scriptId, confirm: true });
    const output = await cli(
      ['run', 'script-runner.runs', 'output', runId, '--cursor', '4096'],
      '',
      env
    );
    expect(output.exit).toBe(0);
    expect(JSON.parse(output.stdout).data.input).toEqual({ id: runId, cursor: 4096 });
    const gated = await cli(
      ['run', 'script-runner.runs', 'output', runId, '--limit', '2'],
      '',
      env
    );
    expect(gated.exit).toBe(2);
  });

  it('accepts Script Runner IDs and composable history filters', async () => {
    const origin = await instance('script-test', token);
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const id = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const list = await cli(
      ['list', 'script-runner.runs', '--filter', 'scriptId', id, '--filter', 'status', 'failed'],
      '',
      env
    );
    expect(list.exit).toBe(0);
    expect(JSON.parse(list.stdout).data.input).toEqual({
      scriptId: id,
      status: 'failed',
      limit: 50,
    });
    const get = await cli(['get', 'script-runner.scripts', id], '', env);
    expect(get.exit).toBe(0);
    expect(JSON.parse(get.stdout).data.input).toEqual({ id });
  });

  it('creates, reads, and patches saved script definitions through the CLI', async () => {
    const resource = 'script-runner.scripts';
    const id = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const source = 'if True:\n\tprint(1)\n';
    const origin = await instance('script-definitions', token, (url, input) =>
      url?.endsWith('/source') ? { id, source } : { url, input }
    );
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const draft = { title: 'Report', language: 'python', cwd: '/tmp', source };
    const create = await cli(['create', resource, '--input', '-'], JSON.stringify(draft), env);
    expect(create.exit).toBe(0);
    expect(JSON.parse(create.stdout).data).toMatchObject({
      url: `/api/cli/v1/resources/${resource}/create`,
      input: draft,
    });

    const view = await cli(['get', resource, id, '--source', '--format', 'table'], '', env);
    expect(view.exit).toBe(0);
    expect(view.stdout).toBe(source);
    const json = await cli(['get', resource, id, '--source', '--format', 'json'], '', env);
    expect(JSON.parse(json.stdout).data).toEqual({ id, source });

    const patch = { source: 'print(2)' };
    const edit = await cli(['update', resource, id, '--input', '-'], JSON.stringify(patch), env);
    expect(edit.exit).toBe(0);
    expect(JSON.parse(edit.stdout).data).toEqual({
      url: `/api/cli/v1/resources/${resource}/edit`,
      input: { id, ...patch },
    });
    const rename = await cli(
      ['update', resource, id, '--input', '-'],
      '{"title":"New title"}',
      env
    );
    expect(rename.exit).toBe(0);
    expect(JSON.parse(rename.stdout).data.url).toBe(`/api/cli/v1/resources/${resource}/update`);
    const duplicated = await cli(
      ['update', resource, id, '--input', '-'],
      JSON.stringify({ id, ...patch })
    );
    expect(duplicated.exit).toBe(2);
    expect(JSON.parse(duplicated.stderr).error.message).toMatch(/identifier only once/i);

    const typo = await cli(['get', resource, id, '--sorce']);
    expect(typo.exit).toBe(2);
    expect(JSON.parse(typo.stderr).error.fields).toContain('--source');
  });

  it('sends typed process IDs and supports endpoint filters through the CLI', async () => {
    const origin = await instance('inventory-test', token);
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const get = await cli(['get', 'processes', '421'], '', env);
    expect(get.exit).toBe(0);
    expect(JSON.parse(get.stdout).data.input).toEqual({ pid: 421 });
    const list = await cli(
      [
        'list',
        'endpoints',
        '--filter',
        'method',
        'POST',
        '--filter',
        'type',
        'webhook',
        '--limit',
        '8',
      ],
      '',
      env
    );
    expect(list.exit).toBe(0);
    expect(JSON.parse(list.stdout).data.input).toEqual({
      method: 'POST',
      type: 'webhook',
      limit: 8,
    });
  });

  it('validates Script Runner metadata edits, stop requests, and malformed tokens', async () => {
    const origin = await instance('script-controls', token);
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };
    const id = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const edit = await cli(['update', 'script-runner.scripts', id, '--title', 'Nightly'], '', env);
    expect(edit.exit).toBe(0);
    expect(JSON.parse(edit.stdout).data.input).toEqual({ id, title: 'Nightly' });
    const stop = await cli(['run', 'script-runner.runs', 'stop', id], '', env);
    expect(stop.exit).toBe(0);
    expect(JSON.parse(stop.stdout).data.input).toEqual({ id });
    const missingOutputId = await cli(['run', 'script-runner.runs', 'output', '--format=table']);
    expect(missingOutputId.exit).toBe(2);
    expect(missingOutputId.stderr).toContain('Try: servermon run script-runner.runs output ID');
    const missingStopId = await cli(['run', 'script-runner.runs', 'stop', '--format=table']);
    expect(missingStopId.exit).toBe(2);
    expect(missingStopId.stderr).toContain('Try: servermon run script-runner.runs stop ID');
    const missingGetId = await cli(['get', 'script-runner.runs', '--format=table']);
    expect(missingGetId.exit).toBe(2);
    expect(missingGetId.stderr).toContain('Try: servermon get script-runner.runs ID');
    const invalid = await cli(['modules'], '', { ...env, SERVERMON_TOKEN: 'malformed' });
    expect(invalid.exit).toBe(3);
    expect(invalid.stdout).toBe('');
    expect(JSON.parse(invalid.stderr).error.message).toMatch(/invalid.*token format/i);
  });

  it('formats script-runner.runs responses in table mode while keeping json intact', async () => {
    const runId = 'c16587f2-d387-4a94-a773-2d44ebe53828';
    const scriptId = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const runSummary = {
      id: runId,
      scriptId,
      title: 'Nightly backup',
      language: 'python',
      status: 'succeeded',
      createdAt: '2026-12-21T12:00:00.000Z',
      startedAt: '2026-12-21T12:00:01.000Z',
      finishedAt: '2026-12-21T12:00:05.000Z',
      exitCode: 0,
      stopRequestedAt: null,
    };
    const runOutput = {
      id: runId,
      status: 'succeeded',
      truncated: false,
      entries: [{ time: '2026-12-21T12:00:02.000Z', stream: 'stdout', text: 'backup ok\n' }],
    };
    const origin = await instance('script-runs-human', token, (url) => {
      if (url?.endsWith('/script-runner.runs/list')) return [runSummary];
      if (url?.endsWith('/script-runner.runs/get')) return runSummary;
      if (url?.endsWith('/script-runner.runs/stop')) {
        return { id: runId, status: 'running', stopRequestedAt: '2026-12-21T12:00:03.000Z' };
      }
      if (url?.endsWith('/script-runner.runs/output')) return runOutput;
      return {};
    });
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };

    const listTable = await cli(['list', 'script-runner.runs', '--format=table'], '', env);
    expect(listTable.exit).toBe(0);
    expect(listTable.stdout).toContain('Nightly backup');
    expect(listTable.stdout).toContain('Python');
    expect(listTable.stdout).toContain('Succeeded');

    const getTable = await cli(['get', 'script-runner.runs', runId, '--format=table'], '', env);
    expect(getTable.exit).toBe(0);
    expect(getTable.stdout).toContain('Succeeded');
    expect(getTable.stdout).toContain('Python');

    const stopTable = await cli(
      ['run', 'script-runner.runs', 'stop', runId, '--format=table'],
      '',
      env
    );
    expect(stopTable.exit).toBe(0);
    expect(stopTable.stdout).toContain(`servermon get script-runner.runs ${runId}`);

    const outputTable = await cli(
      ['run', 'script-runner.runs', 'output', runId, '--format=table'],
      '',
      env
    );
    expect(outputTable.exit).toBe(0);
    expect(outputTable.stdout).toContain(`Run: ${runId} (Succeeded)`);
    expect(outputTable.stdout).toContain('[stdout] backup ok\n');
    expect(outputTable.stdout).not.toContain('[{"time"');

    const outputJson = await cli(
      ['run', 'script-runner.runs', 'output', runId, '--format=json'],
      '',
      env
    );
    expect(outputJson.exit).toBe(0);
    expect(JSON.parse(outputJson.stdout).data).toEqual(runOutput);
  });

  it('prints one JSON error for invalid arguments and for transport failures', async () => {
    const invalid = await cli(['list', 'fleet.nodes', '--limit', 'oops', '--format', 'json']);
    expect(invalid.exit).toBe(2);
    expect(invalid.stdout).toBe('');
    expect(JSON.parse(invalid.stderr).error.code).toBe('INVALID_INPUT');
    const network = await cli(['modules', '--format=json'], '', {
      SERVERMON_SERVER: 'http://127.0.0.1:0',
      SERVERMON_TOKEN: token,
    });
    expect(network.exit).toBe(9);
    expect(network.stdout).toBe('');
    expect(JSON.parse(network.stderr).error.code).toBe('TRANSPORT_ERROR');
  });

  it('switches between named contexts without mixing credentials', async () => {
    const secondToken = 'servermon_pat_' + 'c'.repeat(43);
    const prod = await instance('prod', token);
    const stage = await instance('stage', secondToken);
    expect(
      (await cli(['auth', 'login', '--context', 'prod', '--server', prod, '--token-stdin'], token))
        .exit
    ).toBe(0);
    expect(
      (
        await cli(
          ['--context', 'stage', 'auth', 'login', '--server', stage, '--token-stdin'],
          secondToken
        )
      ).exit
    ).toBe(0);

    const prodList = await cli(
      ['--context', 'prod', 'list', 'fleet.nodes', '--input', '-'],
      '{"status":"offline","limit":2}',
      { SERVERMON_SERVER: stage, SERVERMON_TOKEN: secondToken }
    );
    expect(prodList.exit).toBe(0);
    expect(prodList.stderr).toBe('');
    expect(JSON.parse(prodList.stdout).data).toEqual({
      name: 'prod',
      input: { status: 'offline', limit: 2 },
    });
    const stageList = await cli([
      'list',
      'fleet.nodes',
      '--context',
      'stage',
      '--filter',
      'status',
      'offline',
    ]);
    expect(JSON.parse(stageList.stdout).data.name).toBe('stage');
    const contexts = await cli(['context', 'list']);
    expect(JSON.parse(contexts.stdout).data).toEqual([
      { name: 'prod', server: prod },
      { name: 'stage', server: stage },
    ]);
    expect(contexts.stdout).not.toContain('servermon_pat_');
    expect((await cli(['--context', 'prod', 'auth', 'logout'])).exit).toBe(0);
    expect((await cli(['--context', 'prod', 'auth', 'status'])).exit).toBe(3);
  });

  it('renders auth, script-runner, and ai-runner status cleanly in table mode while keeping json intact', async () => {
    const authPayload = {
      scope: 'read execute',
      permissions: ['read', 'execute'],
      tokenName: 'ops-token',
      expiresAt: '2027-01-01T00:00:00.000Z',
    };
    const scriptStatusPayload = {
      supported: true,
      online: true,
      runtimes: ['bash', 'python'],
    };
    const aiStatusPayload = {
      maxConcurrentRuns: 4,
      schedulesGloballyEnabled: true,
      queued: 1,
      running: 2,
      retrying: 0,
    };
    const origin = await instance('status-render-test', token, (url) => {
      if (url === '/api/cli/v1/session') return authPayload;
      if (url === '/api/cli/v1/resources/script-runner/status') return scriptStatusPayload;
      if (url === '/api/cli/v1/resources/ai-runner/status') return aiStatusPayload;
      return {};
    });
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };

    const authTable = await cli(['auth', 'status', '--format=table'], '', env);
    expect(authTable.exit, authTable.stderr).toBe(0);
    expect(authTable.stdout).toContain('Environment');
    expect(authTable.stdout).toContain('ops-token');
    expect(authTable.stdout).toContain('read, execute');
    expect(authTable.stdout).not.toContain('["read"');

    const authJson = await cli(['auth', 'status', '--format=json'], '', env);
    expect(authJson.exit, authJson.stderr).toBe(0);
    expect(JSON.parse(authJson.stdout).data).toMatchObject({
      ...authPayload,
      context: null,
      server: origin,
      source: 'environment',
    });

    const scriptTable = await cli(['run', 'script-runner', 'status', '--format=table'], '', env);
    expect(scriptTable.exit, scriptTable.stderr).toBe(0);
    expect(scriptTable.stdout).toContain('Online');
    expect(scriptTable.stdout).toContain('bash, python');
    expect(scriptTable.stdout).not.toContain('["bash"');

    const scriptJson = await cli(['run', 'script-runner', 'status', '--format=json'], '', env);
    expect(scriptJson.exit, scriptJson.stderr).toBe(0);
    expect(JSON.parse(scriptJson.stdout).data).toEqual(scriptStatusPayload);

    const aiTable = await cli(['run', 'ai-runner', 'status', '--format=table'], '', env);
    expect(aiTable.exit, aiTable.stderr).toBe(0);
    expect(aiTable.stdout).toContain('Enabled');
    expect(aiTable.stdout).not.toContain('schedulesGloballyEnabled');

    const aiJson = await cli(['run', 'ai-runner', 'status', '--format=json'], '', env);
    expect(aiJson.exit, aiJson.stderr).toBe(0);
    expect(JSON.parse(aiJson.stdout).data).toEqual(aiStatusPayload);
  });

  it('validates create actions and renders ai-runner.workspaces cleanly while keeping json intact', async () => {
    const id = 'a'.repeat(24);
    const workspacesPayload = [
      {
        _id: id,
        name: 'ServerMon',
        path: '/opt/servermon/repo',
        blocking: false,
        isGitRepo: true,
        gitWorktreesEnabled: true,
        enabled: true,
        createdAt: '2026-12-13T10:00:00.000Z',
        updatedAt: '2026-12-13T12:00:00.000Z',
      },
    ];
    const origin = await instance('workspaces-test', token, (url) => {
      if (url?.endsWith('/list')) return workspacesPayload;
      if (url?.endsWith('/get')) return workspacesPayload[0];
      if (url?.endsWith('/detect-git')) return { isGitRepo: true };
      if (url?.endsWith('/delete')) return { id, deleted: true };
      return {};
    });
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };

    const missingCreateInput = await cli(['create', 'ai-runner.workspaces'], '', env);
    expect(missingCreateInput.exit).toBe(2);
    expect(JSON.parse(missingCreateInput.stderr).error.fields).toContain(
      'servermon create ai-runner.workspaces --input FILE'
    );

    const invalidCreateResource = await cli(['create', 'fleet.nodes'], '', env);
    expect(invalidCreateResource.exit).toBe(2);
    expect(JSON.parse(invalidCreateResource.stderr).error.code).toBe('ACTION_UNKNOWN');

    const tableList = await cli(['list', 'ai-runner.workspaces', '--format=table'], '', env);
    expect(tableList.exit, tableList.stderr).toBe(0);
    expect(tableList.stdout).toContain('ServerMon');
    expect(tableList.stdout).toContain('Worktrees');
    expect(tableList.stdout).not.toContain('gitWorktreesEnabled');

    const jsonList = await cli(['list', 'ai-runner.workspaces', '--format=json'], '', env);
    expect(jsonList.exit, jsonList.stderr).toBe(0);
    expect(JSON.parse(jsonList.stdout).data).toEqual(workspacesPayload);

    const tableDetectGit = await cli(
      ['run', 'ai-runner.workspaces', 'detect-git', '--input', '-', '--format=table'],
      '{"path":"/opt/servermon/repo"}',
      env
    );
    expect(tableDetectGit.exit, tableDetectGit.stderr).toBe(0);
    expect(tableDetectGit.stdout).toContain('gitRepository');
    expect(tableDetectGit.stdout).toContain('Yes');

    const jsonDelete = await cli(
      ['run', 'ai-runner.workspaces', 'delete', id, '-y', '--format=json'],
      '',
      env
    );
    expect(jsonDelete.exit, jsonDelete.stderr).toBe(0);
    expect(JSON.parse(jsonDelete.stdout).data).toEqual({ id, deleted: true });

    const missingDeleteId = await cli(
      ['run', 'ai-runner.workspaces', 'delete', '-y', '--format=json'],
      '',
      env
    );
    expect(missingDeleteId.exit).toBe(2);
    expect(JSON.parse(missingDeleteId.stderr).error.fields).toContain(
      'servermon run ai-runner.workspaces delete ID -y'
    );

    const extraDirId = await cli(
      ['run', 'ai-runner.workspaces', 'directories', id, '--format=json'],
      '',
      env
    );
    expect(extraDirId.exit).toBe(2);
    expect(JSON.parse(extraDirId.stderr).error.fields).toContain(
      'servermon run ai-runner.workspaces directories'
    );
  });

  it('renders endpoints logs cleanly in table mode while keeping json intact', async () => {
    const logsPayload = {
      slug: 'billing-hook',
      total: 42,
      logs: [
        {
          id: 'a1b2c3d4e5f6a1b2c3d4e5f6',
          method: 'POST',
          statusCode: 500,
          duration: 24,
          triggeredBy: 'external',
          createdAt: '2026-12-14T08:00:00.000Z',
        },
      ],
    };
    const origin = await instance('endpoint-logs-render-test', token, () => logsPayload);
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };

    const table = await cli(
      ['run', 'endpoints', 'logs', 'billing-hook', '--format=table'],
      '',
      env
    );
    expect(table.exit, table.stderr).toBe(0);
    expect(table.stdout).toContain('Endpoint: billing-hook (42 total)');
    expect(table.stdout).toContain('24ms');
    expect(table.stdout).toContain('external');
    expect(table.stdout).not.toContain('[{"id":');

    const json = await cli(['run', 'endpoints', 'logs', 'billing-hook', '--format=json'], '', env);
    expect(json.exit, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout).data).toEqual(logsPayload);
  });

  it('renders endpoint summaries, output, and deletes cleanly in table mode while keeping json intact', async () => {
    const executionId = 'a1b2c3d4e5f6a1b2c3d4e5f6';
    const summaryPayload = {
      slug: 'billing-hook',
      name: 'Billing hook',
      method: 'POST',
      type: 'webhook',
      enabled: true,
      executionCount: 7,
      lastExecutedAt: null,
      lastStatus: null,
    };
    const outputPayload = {
      id: executionId,
      slug: 'billing-hook',
      method: 'POST',
      statusCode: 200,
      duration: 15,
      triggeredBy: 'external',
      createdAt: '2026-12-21T12:00:00.000Z',
      error: null,
      stdout: 'first\nsecond',
      stderr: null,
      requestBody: null,
      responseBody: '{"ok":true}',
    };
    const origin = await instance('endpoint-human-render-test', token, (url) => {
      if (url?.endsWith('/endpoints/output')) return outputPayload;
      if (url?.endsWith('/endpoints/delete')) return { slug: 'billing-hook', deleted: true };
      return summaryPayload;
    });
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };

    const getTable = await cli(['get', 'endpoints', 'billing-hook', '--format=table'], '', env);
    expect(getTable.exit, getTable.stderr).toBe(0);
    expect(getTable.stdout).toContain('Webhook');
    expect(getTable.stdout).toContain('Enabled');
    expect(getTable.stdout).not.toContain('true');

    const getJson = await cli(['get', 'endpoints', 'billing-hook', '--format=json'], '', env);
    expect(getJson.exit, getJson.stderr).toBe(0);
    expect(JSON.parse(getJson.stdout).data).toEqual(summaryPayload);

    const outTable = await cli(
      ['run', 'endpoints', 'output', 'billing-hook', '--execution', executionId, '--format=table'],
      '',
      env
    );
    expect(outTable.exit, outTable.stderr).toBe(0);
    expect(outTable.stdout).toContain('15ms');
    expect(outTable.stdout).toContain('\nStdout:\nfirst\nsecond\n');
    expect(outTable.stdout).toContain('\nResponse body:\n{"ok":true}\n');

    const delTable = await cli(
      ['run', 'endpoints', 'delete', 'billing-hook', '-y', '--format=table'],
      '',
      env
    );
    expect(delTable.exit, delTable.stderr).toBe(0);
    expect(delTable.stdout).toContain('Deleted');
    expect(delTable.stdout).not.toContain('true');
  });

  it('renders script-runner.scripts start cleanly in table mode while keeping json intact', async () => {
    const scriptId = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const runPayload = {
      run: {
        id: 'c16587f2-d387-4a94-a773-2d44ebe53829',
        scriptId,
        title: 'Nightly backup',
        language: 'python',
        cwd: '/srv/scripts',
        attachmentCount: 1,
        args: ['--check'],
        timeoutSeconds: 300,
        status: 'queued',
        pythonEnvironment: {
          environmentId: 'env-1',
          revisionId: 'rev-1',
          name: 'ops-py',
          pythonVersion: '3.12',
        },
        requestedBy: 'cli:ops',
        createdAt: '2026-12-14T13:40:00.000Z',
      },
    };
    const origin = await instance('script-start-render-test', token, () => runPayload);
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };

    const table = await cli(
      ['run', 'script-runner.scripts', 'start', scriptId, '-y', '--format=table'],
      '',
      env
    );
    expect(table.exit, table.stderr).toBe(0);
    expect(table.stdout).toContain('Nightly backup');
    expect(table.stdout).toContain('Queued');
    expect(table.stdout).toContain('Python');
    expect(table.stdout).toContain('ops-py (3.12)');
    expect(table.stdout).not.toContain('{"id":');

    const json = await cli(
      ['run', 'script-runner.scripts', 'start', scriptId, '-y', '--format=json'],
      '',
      env
    );
    expect(json.exit, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout).data).toEqual(runPayload);
  });

  it('formats script-runner.scripts list, detail, and mutations cleanly and suggests missing inputs', async () => {
    const scriptId = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const scriptSummary = {
      id: scriptId,
      title: 'Nightly backup',
      folder: 'Ops',
      language: 'python',
      updatedAt: '2026-12-27T12:34:56.789Z',
    };

    const missingGetId = await cli(['get', 'script-runner.scripts', '--format=table']);
    expect(missingGetId.exit).toBe(2);
    expect(missingGetId.stderr).toContain('Try: servermon get script-runner.scripts ID');

    const missingSourceId = await cli([
      'get',
      'script-runner.scripts',
      '--source',
      '--format=table',
    ]);
    expect(missingSourceId.exit).toBe(2);
    expect(missingSourceId.stderr).toContain(
      'Try: servermon get script-runner.scripts ID --source'
    );

    const missingScheduleId = await cli([
      'run',
      'script-runner.scripts',
      'schedule',
      '--format=table',
    ]);
    expect(missingScheduleId.exit).toBe(2);
    expect(missingScheduleId.stderr).toContain(
      'Try: servermon run script-runner.scripts schedule ID'
    );

    const missingEditInput = await cli([
      'run',
      'script-runner.scripts',
      'edit',
      scriptId,
      '--format=json',
    ]);
    expect(missingEditInput.exit).toBe(2);
    expect(JSON.parse(missingEditInput.stderr).error.fields).toContain(
      `servermon update script-runner.scripts ${scriptId} --input FILE`
    );

    const missingCreateInput = await cli(['create', 'script-runner.scripts', '--format=json']);
    expect(missingCreateInput.exit).toBe(2);
    expect(JSON.parse(missingCreateInput.stderr).error.fields).toEqual([
      'servermon create script-runner.scripts --input FILE',
      'servermon describe script-runner.scripts create --format json',
    ]);

    const missingUpdateId = await cli([
      'update',
      'script-runner.scripts',
      '--title',
      'Renamed',
      '--format=table',
    ]);
    expect(missingUpdateId.exit).toBe(2);
    expect(missingUpdateId.stderr).toContain(
      'Try: servermon update script-runner.scripts ID --title "New title"'
    );
    expect(missingUpdateId.stderr).toContain(
      'Try: servermon update script-runner.scripts ID --input FILE'
    );

    const missingUpdateFields = await cli([
      'update',
      'script-runner.scripts',
      scriptId,
      '--format=json',
    ]);
    expect(missingUpdateFields.exit).toBe(2);
    expect(JSON.parse(missingUpdateFields.stderr).error.fields).toEqual([
      `servermon update script-runner.scripts ${scriptId} --title "New title"`,
      `servermon update script-runner.scripts ${scriptId} --input FILE`,
    ]);

    const origin = await instance('script-scripts-render-test', token, (url) => {
      if (url?.endsWith('/script-runner.scripts/list')) return [scriptSummary];
      if (url?.endsWith('/script-runner.scripts/get')) return scriptSummary;
      if (url?.endsWith('/script-runner.scripts/create')) return scriptSummary;
      if (url?.endsWith('/script-runner.scripts/update')) return { id: scriptId, updated: true };
      if (url?.endsWith('/script-runner.scripts/delete')) return { id: scriptId, deleted: true };
      return null;
    });
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };

    const listTable = await cli(['list', 'script-runner.scripts', '--format=table'], '', env);
    expect(listTable.exit, listTable.stderr).toBe(0);
    expect(listTable.stdout).toContain('Nightly backup');
    expect(listTable.stdout).toContain('Python');
    expect(listTable.stdout).toContain('2026-12-27 12:34Z');

    const getTable = await cli(
      ['get', 'script-runner.scripts', scriptId, '--format=table'],
      '',
      env
    );
    expect(getTable.exit, getTable.stderr).toBe(0);
    expect(getTable.stdout).toContain('Ops');
    expect(getTable.stdout).toContain('Python');
    expect(getTable.stdout).toContain('2026-12-27 12:34:56Z');
    expect(getTable.stdout).not.toContain('2026-12-27T12:34:56.789Z');

    const updateTable = await cli(
      ['update', 'script-runner.scripts', scriptId, '--title', 'Renamed', '--format=table'],
      '',
      env
    );
    expect(updateTable.exit, updateTable.stderr).toBe(0);
    expect(updateTable.stdout).toContain('Updated');
    expect(updateTable.stdout).not.toContain('true');

    const deleteTable = await cli(
      ['run', 'script-runner.scripts', 'delete', scriptId, '-y', '--format=table'],
      '',
      env
    );
    expect(deleteTable.exit, deleteTable.stderr).toBe(0);
    expect(deleteTable.stdout).toContain('Deleted');
    expect(deleteTable.stdout).not.toContain('true');

    const listJson = await cli(['list', 'script-runner.scripts', '--format=json'], '', env);
    expect(listJson.exit, listJson.stderr).toBe(0);
    expect(JSON.parse(listJson.stdout).data).toEqual([scriptSummary]);
  });

  it('validates apps rollback flags with actionable suggestions and renders app detail and operation tables cleanly', async () => {
    const missingSlug = await cli(['run', 'apps', 'rollback', '--format=json']);
    expect(missingSlug.exit).toBe(2);
    expect(JSON.parse(missingSlug.stderr).error).toMatchObject({
      code: 'INVALID_INPUT',
      fields: ['servermon run apps rollback SLUG --release RELEASE_ID -y'],
    });

    const missingRelease = await cli(['run', 'apps', 'rollback', 'web', '-y', '--format=json']);
    expect(missingRelease.exit).toBe(2);
    expect(JSON.parse(missingRelease.stderr).error).toMatchObject({
      code: 'INVALID_INPUT',
      fields: ['servermon run apps rollback web --release RELEASE_ID -y'],
    });
    expect(JSON.parse(missingRelease.stderr).error.message).toContain('servermon get apps web');

    const missingConfirm = await cli([
      'run',
      'apps',
      'rollback',
      'web',
      '--release',
      '20261208-101500-abc123',
    ]);
    expect(missingConfirm.exit).toBe(2);
    expect(JSON.parse(missingConfirm.stderr).error).toMatchObject({
      code: 'INVALID_INPUT',
      fields: ['servermon run apps rollback web --release 20261208-101500-abc123 -y'],
    });

    const missingGetSlug = await cli(['get', 'apps', '--format=json']);
    expect(missingGetSlug.exit).toBe(2);
    expect(JSON.parse(missingGetSlug.stderr).error).toMatchObject({
      code: 'INVALID_INPUT',
      fields: ['servermon get apps SLUG', 'servermon list apps'],
    });

    const deployAlias = await cli(['deploy', 'app', '--format=json']);
    expect(deployAlias.exit).toBe(2);
    expect(JSON.parse(deployAlias.stderr).error.fields).toContain(
      'servermon run apps deploy SLUG -y'
    );

    const rollbackAlias = await cli(['rollback', 'app', '--format=json']);
    expect(rollbackAlias.exit).toBe(2);
    expect(JSON.parse(rollbackAlias.stderr).error.fields).toContain(
      'servermon run apps rollback SLUG --release RELEASE_ID -y'
    );

    const appListPayload = [
      {
        slug: 'web',
        name: 'Web',
        status: 'running',
        domain: 'web.example.com',
        port: 3000,
        tlsEnabled: true,
        sourceType: 'git',
        lastDeployedAt: '2026-12-08T10:16:00.000Z',
      },
    ];
    const appPayload = {
      slug: 'web',
      name: 'Web',
      status: 'running',
      domain: 'web.example.com',
      port: 3000,
      tlsEnabled: true,
      sourceType: 'git',
      lastDeployedAt: '2026-12-08T10:16:00.000Z',
      currentReleaseId: '20261208-101500-ccc111',
      releases: [
        {
          id: '20261208-101500-ccc111',
          status: 'active',
          createdAt: '2026-12-08T10:15:00.000Z',
          activatedAt: '2026-12-08T10:16:00.000Z',
        },
        {
          id: '20261207-090000-bbb222',
          status: 'superseded',
          createdAt: '2026-12-07T09:00:00.000Z',
          activatedAt: null,
        },
      ],
    };
    const operationPayload = {
      id: 'op_c16587f2-d387-4a94-a773-2d44ebe53827',
      trigger: 'manual',
      appId: 'app-1',
      type: 'rollback',
      status: 'queued',
      phase: 'queued',
      createdAt: '2026-12-14T17:00:00.000Z',
    };
    const origin = await instance('apps-rollback-render-test', token, (url) => {
      if (url === '/api/cli/v1/resources/apps/list') return appListPayload;
      if (url === '/api/cli/v1/resources/apps/get') return appPayload;
      if (url === '/api/cli/v1/resources/apps/rollback') return { operation: operationPayload };
      if (url === '/api/cli/v1/resources/apps.operations/get') return operationPayload;
      return {};
    });
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };

    const appListTable = await cli(['list', 'apps', '--format=table'], '', env);
    expect(appListTable.exit, appListTable.stderr).toBe(0);
    expect(appListTable.stdout).toContain('Running');
    expect(appListTable.stdout).toContain('Enabled');
    expect(appListTable.stdout).toContain('Git');
    expect(appListTable.stdout).toContain('2026-12-08 10:16:00Z');
    expect(appListTable.stdout).not.toContain('2026-12-08T10:16:00.000Z');

    const appListJson = await cli(['list', 'apps', '--format=json'], '', env);
    expect(appListJson.exit, appListJson.stderr).toBe(0);
    expect(JSON.parse(appListJson.stdout).data).toEqual(appListPayload);

    const appTable = await cli(['get', 'apps', 'web', '--format=table'], '', env);
    expect(appTable.exit, appTable.stderr).toBe(0);
    expect(appTable.stdout).toContain('2026-12-08 10:16:00Z');
    expect(appTable.stdout).toContain('2026-12-08 10:15:00Z');
    expect(appTable.stdout).not.toContain('2026-12-08T10:16:00.000Z');
    expect(appTable.stdout).toContain('Releases (2):');
    expect(appTable.stdout).toContain('20261207-090000-bbb222');
    expect(appTable.stdout).toContain('Superseded');
    expect(appTable.stdout).not.toContain('[{"id":');

    const appJson = await cli(['get', 'apps', 'web', '--format=json'], '', env);
    expect(appJson.exit, appJson.stderr).toBe(0);
    expect(JSON.parse(appJson.stdout).data).toEqual(appPayload);

    const rollbackTable = await cli(
      [
        'run',
        'apps',
        'rollback',
        'web',
        '--release',
        '20261207-090000-bbb222',
        '-y',
        '--format=table',
      ],
      '',
      env
    );
    expect(rollbackTable.exit, rollbackTable.stderr).toBe(0);
    expect(rollbackTable.stdout).toContain('op_c16587f2-d387-4a94-a773-2d44ebe53827');
    expect(rollbackTable.stdout).toContain('Rollback');
    expect(rollbackTable.stdout).toContain('Queued');
    expect(rollbackTable.stdout).not.toContain('{"id":');

    const rollbackJson = await cli(
      [
        'run',
        'apps',
        'rollback',
        'web',
        '--release',
        '20261207-090000-bbb222',
        '-y',
        '--format=json',
      ],
      '',
      env
    );
    expect(rollbackJson.exit, rollbackJson.stderr).toBe(0);
    expect(JSON.parse(rollbackJson.stdout).data).toEqual({ operation: operationPayload });

    const operationTable = await cli(
      ['get', 'apps.operations', 'op_c16587f2-d387-4a94-a773-2d44ebe53827', '--format=table'],
      '',
      env
    );
    expect(operationTable.exit, operationTable.stderr).toBe(0);
    expect(operationTable.stdout).toContain('Rollback');
    expect(operationTable.stdout).toContain('Manual');
  });
});

describe('cron CLI', () => {
  it('requires confirmation before running or deleting jobs and suggests cron resources', async () => {
    const startMissingId = await cli(['run', 'crons', 'start', '--format=json']);
    expect(startMissingId.exit).toBe(2);
    expect(JSON.parse(startMissingId.stderr).error.fields).toEqual([
      'servermon run crons start ID -y',
    ]);

    const start = await cli(['run', 'crons', 'start', 'job-id', '--format=json']);
    expect(start.exit).toBe(2);
    expect(start.stderr).toContain('confirm');
    expect(JSON.parse(start.stderr).error.fields).toEqual(['servermon run crons start job-id -y']);

    const runsMissingId = await cli(['run', 'crons', 'runs', '--format=json']);
    expect(runsMissingId.exit).toBe(2);
    expect(JSON.parse(runsMissingId.stderr).error.fields).toEqual(['servermon run crons runs ID']);

    const getMissingId = await cli(['get', 'crons', '--format=json']);
    expect(getMissingId.exit).toBe(2);
    expect(JSON.parse(getMissingId.stderr).error.fields).toEqual(['servermon get crons ID']);

    const createMissingInput = await cli(['create', 'crons', '--format=json']);
    expect(createMissingInput.exit).toBe(2);
    expect(createMissingInput.stderr).toContain('--input');
    expect(JSON.parse(createMissingInput.stderr).error.fields).toEqual([
      'servermon create crons --input FILE',
      'servermon describe crons create --format json',
    ]);

    const updateMissingId = await cli(['update', 'crons', '--format=json']);
    expect(updateMissingId.exit).toBe(2);
    expect(JSON.parse(updateMissingId.stderr).error.fields).toEqual([
      'servermon update crons ID --input FILE',
    ]);

    const updateMissingInput = await cli(['update', 'crons', 'job-id', '--format=json']);
    expect(updateMissingInput.exit).toBe(2);
    expect(updateMissingInput.stderr).toContain('--input');
    expect(JSON.parse(updateMissingInput.stderr).error.fields).toEqual([
      'servermon update crons job-id --input FILE',
      'servermon describe crons update --format json',
    ]);

    const deleteShortcut = await cli(['delete', 'crons', 'job-id', '--format=json']);
    expect(deleteShortcut.exit).toBe(2);
    expect(JSON.parse(deleteShortcut.stderr).error.fields).toContain(
      'servermon run crons delete ID -y'
    );

    const typo = await cli(['list', 'cron', '--format=json']);
    expect(typo.exit).toBe(2);
    expect(typo.stderr).toContain('crons');
  });

  it('formats cron snapshot, job, runs, and start output cleanly while preserving JSON', async () => {
    const job = {
      id: 'job-1',
      minute: '0',
      hour: '2',
      dayOfMonth: '*',
      month: '*',
      dayOfWeek: '*',
      command: '/usr/local/bin/backup.sh',
      expression: '0 2 * * *',
      user: 'root',
      source: 'user',
      enabled: true,
      nextRuns: ['2026-12-21T02:00:00.000Z'],
    };
    const snapshot = {
      source: 'crontab',
      crontabAvailable: true,
      summary: {
        total: 1,
        active: 1,
        disabled: 0,
        userCrons: 1,
        systemCrons: 0,
        nextRunJob: 'job-1',
        nextRunTime: '2026-12-21T02:00:00.000Z',
      },
      jobs: [job],
      systemDirs: [],
      recentLogs: [],
      timestamp: '2026-12-20T07:00:00.000Z',
    };
    const run = {
      runId: 'run-1',
      jobId: 'job-1',
      command: '/usr/local/bin/backup.sh',
      pid: 123,
      status: 'running',
      exitCode: null,
      stdout: '',
      stderr: '',
      startedAt: '2026-12-20T07:00:00.000Z',
    };
    const origin = await instance('cron-render-test', token, (url) => {
      if (url === '/api/cli/v1/resources/crons/list') return snapshot;
      if (url === '/api/cli/v1/resources/crons/get') return job;
      if (url === '/api/cli/v1/resources/crons/runs') return [run];
      if (url === '/api/cli/v1/resources/crons/start') return run;
      if (url === '/api/cli/v1/resources/crons/delete')
        return { success: true, message: 'Cron job deleted successfully' };
      return {};
    });
    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };

    const listTable = await cli(['list', 'crons', '--format=table'], '', env);
    expect(listTable.exit, listTable.stderr).toBe(0);
    expect(listTable.stdout).toContain('Jobs (1):');
    expect(listTable.stdout).toContain('0 2 * * *');
    expect(listTable.stdout).not.toContain('[{"id":');

    const listJson = await cli(['list', 'crons', '--format=json'], '', env);
    expect(listJson.exit, listJson.stderr).toBe(0);
    expect(JSON.parse(listJson.stdout).data).toEqual(snapshot);

    const getTable = await cli(['get', 'crons', 'job-1', '--format=table'], '', env);
    expect(getTable.exit, getTable.stderr).toBe(0);
    expect(getTable.stdout).toContain('Enabled');
    expect(getTable.stdout).not.toContain('["2026-');

    const runsTable = await cli(['run', 'crons', 'runs', 'job-1', '--format=table'], '', env);
    expect(runsTable.exit, runsTable.stderr).toBe(0);
    expect(runsTable.stdout).toContain('Job: job-1 (1 run)');
    expect(runsTable.stdout).toContain('Running');

    const startTable = await cli(
      ['run', 'crons', 'start', 'job-1', '-y', '--format=table'],
      '',
      env
    );
    expect(startTable.exit, startTable.stderr).toBe(0);
    expect(startTable.stdout).toContain('run-1');
    expect(startTable.stdout).toContain('Running');

    const deleteTable = await cli(
      ['run', 'crons', 'delete', 'job-1', '-y', '--format=table'],
      '',
      env
    );
    expect(deleteTable.exit, deleteTable.stderr).toBe(0);
    expect(deleteTable.stdout).toContain('Succeeded');
    expect(deleteTable.stdout).toContain('Cron job deleted successfully');
  });

  it('formats python-environments list and get cleanly and suggests missing IDs', async () => {
    const missingTable = await cli(['get', 'python-environments', '--format=table']);
    expect(missingTable.exit).toBe(2);
    expect(missingTable.stderr).toContain('Provide a Python environment ID.');
    expect(missingTable.stderr).toContain('Try: servermon get python-environments ID');

    const missingJson = await cli(['get', 'python-environments', '--format=json']);
    expect(missingJson.exit).toBe(2);
    expect(JSON.parse(missingJson.stderr).error.fields).toEqual([
      'servermon get python-environments ID',
      'servermon list python-environments',
    ]);

    const envId = '11111111-1111-4111-8111-111111111111';
    const summary = {
      id: envId,
      name: 'analytics',
      activeRevisionId: 'rev-1',
      pythonVersion: '3.12.7',
      latestStage: 'ready',
      revisionCount: 1,
      diskBytes: 10485760,
      deleting: false,
    };
    const detail = {
      ...summary,
      revisions: [
        {
          id: 'rev-1',
          stage: 'ready',
          pythonVersion: '3.12.7',
          packageCount: 8,
          diskBytes: 10485760,
          createdAt: '2026-12-20T10:00:00.000Z',
          finishedAt: '2026-12-20T10:01:00.000Z',
        },
      ],
    };

    const server = createServer((req, res) => {
      if (req.url === '/api/cli/v1/resources/python-environments/list') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            data: [summary],
            meta: { apiVersion: 1, requestId: 'req-py-list', nextCursor: 'cur-2' },
          })
        );
        return;
      }
      if (req.url === '/api/cli/v1/resources/python-environments/get') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            data: detail,
            meta: { apiVersion: 1, requestId: 'req-py-get' },
          })
        );
        return;
      }
      res.writeHead(404).end();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    const origin = 'http://127.0.0.1:' + address.port;

    const env = { SERVERMON_SERVER: origin, SERVERMON_TOKEN: token };

    const listTable = await cli(['list', 'python-environments', '--format=table'], '', env);
    expect(listTable.exit, listTable.stderr).toBe(0);
    expect(listTable.stdout).toContain('analytics');
    expect(listTable.stdout).toContain('10.0 MiB');
    expect(listTable.stdout).toContain('Active');
    expect(listTable.stdout).toContain('Ready');
    expect(listTable.stdout).toContain('Next cursor: cur-2');

    const listJson = await cli(['list', 'python-environments', '--format=json'], '', env);
    expect(listJson.exit, listJson.stderr).toBe(0);
    expect(JSON.parse(listJson.stdout).data).toEqual([summary]);

    const getTable = await cli(['get', 'python-environments', envId, '--format=table'], '', env);
    expect(getTable.exit, getTable.stderr).toBe(0);
    expect(getTable.stdout).toContain('Revisions (1):');
    expect(getTable.stdout).toContain('rev-1');
    expect(getTable.stdout).toContain('2026-12-20 10:00:00Z');
    expect(getTable.stdout).not.toContain('[{"id"');

    const getJson = await cli(['get', 'python-environments', envId, '--format=json'], '', env);
    expect(getJson.exit, getJson.stderr).toBe(0);
    expect(JSON.parse(getJson.stdout).data).toEqual(detail);
  });
});
