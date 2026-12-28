/** @vitest-environment node */
import { createHash } from 'node:crypto';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { canUseCliScope } from '@/lib/cli/contract';
import { GET as capabilities } from './capabilities/route';
import { GET as session } from './session/route';
import { POST as dispatch } from './resources/[resource]/[action]/route';

const crons = vi.hoisted(() => ({
  getSnapshot: vi.fn(),
  createJob: vi.fn(),
  updateJob: vi.fn(),
  deleteJob: vi.fn(),
  runJobNow: vi.fn(),
  listRuns: vi.fn(),
}));
vi.mock('@/lib/crons/service', () => ({ cronsService: crons }));
const readers = vi.hoisted(() => ({ health: vi.fn(), list: vi.fn(), get: vi.fn() }));
const scripts = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  source: vi.fn(),
  create: vi.fn(),
  edit: vi.fn(),
  runs: vi.fn(),
  run: vi.fn(),
  status: vi.fn(),
  schedule: vi.fn(),
  update: vi.fn(),
  stop: vi.fn(),
  start: vi.fn(),
  rerun: vi.fn(),
  deleteScript: vi.fn(),
  updateSchedule: vi.fn(),
  deleteSchedule: vi.fn(),
  output: vi.fn(),
}));
const managedToken = vi.hoisted(() => vi.fn());
const apps = vi.hoisted(() => ({
  enqueue: vi.fn(),
  operation: vi.fn(),
}));
const endpoints = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  enable: vi.fn(),
  disable: vi.fn(),
  duplicate: vi.fn(),
  delete: vi.fn(),
  logs: vi.fn(),
  output: vi.fn(),
}));
const aiRunner = vi.hoisted(() => ({
  executeRun: vi.fn(),
  getRunMetadata: vi.fn(),
  getRun: vi.fn(),
  createAutoflow: vi.fn(),
}));
vi.mock('@/lib/ai-runner/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai-runner/service')>()),
  getAIRunnerService: () => aiRunner,
}));
const reboot = vi.hoisted(() => vi.fn());
const inventory = vi.hoisted(() => ({
  apps: vi.fn(),
  app: vi.fn(),
  endpoints: vi.fn(),
  endpoint: vi.fn(),
  environments: vi.fn(),
  environment: vi.fn(),
  disks: vi.fn(),
  disk: vi.fn(),
  diskHealth: vi.fn(),
  processes: vi.fn(),
  process: vi.fn(),
  processSummary: vi.fn(),
}));
vi.mock('@/lib/cli/readers', () => ({
  readCliHealth: readers.health,
  listCliNodes: readers.list,
  getCliNode: readers.get,
}));
vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/lib/system-reboot', () => ({ requestSystemReboot: reboot }));
vi.mock('@/lib/cli/module-inventory', () => ({
  listCliApps: inventory.apps,
  getCliApp: inventory.app,
  listCliEndpoints: inventory.endpoints,
  getCliEndpoint: inventory.endpoint,
  listCliPythonEnvironments: inventory.environments,
  getCliPythonEnvironment: inventory.environment,
}));
vi.mock('@/lib/cli/apps', () => ({
  enqueueCliAppOperation: apps.enqueue,
  getCliAppOperation: apps.operation,
}));
vi.mock('@/lib/cli/endpoints', () => ({
  createCliEndpoint: endpoints.create,
  updateCliEndpoint: endpoints.update,
  setCliEndpointEnabled: (slug: string, enabled: boolean) =>
    enabled ? endpoints.enable(slug) : endpoints.disable(slug),
  duplicateCliEndpoint: endpoints.duplicate,
  deleteCliEndpoint: endpoints.delete,
  listCliEndpointLogs: endpoints.logs,
  getCliEndpointLog: endpoints.output,
}));
vi.mock('@/lib/cli/host-inventory', () => ({
  listCliDisks: inventory.disks,
  getCliDisk: inventory.disk,
  readCliDiskHealth: inventory.diskHealth,
  listCliProcesses: inventory.processes,
  getCliProcess: inventory.process,
  readCliProcessSummary: inventory.processSummary,
}));
vi.mock('@/lib/cli/script-runner', () => ({
  listCliScripts: scripts.list,
  getCliScript: scripts.get,
  getCliScriptSource: scripts.source,
  createCliScript: scripts.create,
  editCliScript: scripts.edit,
  listCliScriptRuns: scripts.runs,
  getCliScriptRun: scripts.run,
  readCliRunnerStatus: scripts.status,
  getCliScriptSchedule: scripts.schedule,
  updateCliScriptMetadata: scripts.update,
  stopCliScriptRun: scripts.stop,
  startCliScriptRun: scripts.start,
  rerunCliScriptRun: scripts.rerun,
  deleteCliScript: scripts.deleteScript,
  updateCliScriptSchedule: scripts.updateSchedule,
  deleteCliScriptSchedule: scripts.deleteSchedule,
  getRunOutputPage: scripts.output,
}));
vi.mock('@/models/CliToken', () => ({
  default: {
    findOne: () => ({ select: () => ({ read: () => ({ lean: managedToken }) }) }),
  },
}));

const token = 'servermon_pat_' + 'a'.repeat(43);
function request(path: string, options: RequestInit = {}, credential = token) {
  const headers = new Headers(options.headers);
  if (credential) headers.set('authorization', 'Bearer ' + credential);
  return new Request('http://localhost/api/cli/v1/' + path, { ...options, headers });
}

function action(resource: string, name: string, body: string) {
  return dispatch(
    request('resources/' + resource + '/' + name, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    }),
    { params: Promise.resolve({ resource, action: name }) }
  );
}

describe('CLI v1 API', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', createHash('sha256').update(token).digest('hex'));
    vi.stubEnv('SERVERMON_CLI_TOKEN_EXPIRES_AT', '2099-01-01T00:00:00Z');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('uses standard RWX permissions for database discovery and dispatch', async () => {
    const readCatalog = await (await capabilities(request('capabilities'))).json();
    expect(
      readCatalog.data.resources
        .find((r: { name: string }) => r.name === 'databases')
        .actions.map((a: { name: string }) => a.name)
    ).toEqual(['list', 'get']);
    expect((await action('databases', 'deploy', '{}')).status).toBe(403);
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const token = {
      name: 'Database operator',
      permissions: ['read', 'execute'],
      expiresAt: new Date('2099-01-01'),
    };
    managedToken.mockReturnValue(token);
    const catalog = await (await capabilities(request('capabilities'))).json();
    const databases = catalog.data.resources.find(
      (resource: { name: string }) => resource.name === 'databases'
    );
    const actions = databases.actions.map((action: { name: string }) => action.name);
    expect(actions).toContain('deploy');
    expect(actions).not.toContain('create');
    expect((await action('databases', 'create', '{}')).status).toBe(403);
    expect((await action('databases', 'deploy', JSON.stringify({ id: 'orders' }))).status).toBe(
      400
    );
    expect(
      (await action('databases', 'get', JSON.stringify({ id: 'orders', cliActor: 'b'.repeat(24) })))
        .status
    ).toBe(400);
    expect(
      (
        await action(
          'databases',
          'health',
          JSON.stringify({ id: 'orders', confirm: true, action: 'purge' })
        )
      ).status
    ).toBe(400);
  });
  it('dispatches cron actions, checks confirmation, and refuses mock mutations', async () => {
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    managedToken.mockReturnValue({
      name: 'Cron operator',
      expiresAt: new Date('2099-01-01'),
      permissions: ['execute'],
    });
    crons.getSnapshot.mockResolvedValue({
      crontabAvailable: true,
      jobs: [{ id: 'job', source: 'user', command: 'true' }],
    });
    crons.runJobNow.mockReturnValue({ runId: 'run' });
    expect((await action('crons', 'start', JSON.stringify({ id: 'job' }))).status).toBe(400);
    expect(crons.runJobNow).not.toHaveBeenCalled();
    expect(
      (await action('crons', 'start', JSON.stringify({ id: 'job', confirm: true }))).status
    ).toBe(200);
    expect(crons.runJobNow).toHaveBeenCalledWith('job', 'true');
    crons.getSnapshot.mockResolvedValue({ crontabAvailable: false, jobs: [] });
    expect(
      (await action('crons', 'delete', JSON.stringify({ id: 'job', confirm: true }))).status
    ).toBe(409);
    expect(crons.deleteJob).not.toHaveBeenCalled();
  });

  it('discovers AI Runner by existing token permissions and gates output and launch', async () => {
    const id = 'a'.repeat(24);
    const launch = {
      content: 'Summarize the test results',
      agentProfileId: id,
      workingDirectory: '/repo',
    };
    const response = await capabilities(request('capabilities'));
    const catalog = (await response.json()).data.resources;
    const runs = catalog.find(({ name }: { name: string }) => name === 'ai-runner.runs');
    expect(runs.actions.map(({ name }: { name: string }) => name)).toEqual([
      'list',
      'get',
      'active',
    ]);
    expect((await action('ai-runner.runs', 'output', JSON.stringify({ id }))).status).toBe(403);
    expect(
      (await action('ai-runner.runs', 'start', JSON.stringify({ ...launch, confirm: true }))).status
    ).toBe(403);

    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    managedToken.mockReturnValue({
      name: 'Runner',
      expiresAt: new Date('2099-01-01'),
      permissions: ['execute'],
    });
    expect((await action('ai-runner.runs', 'start', JSON.stringify(launch))).status).toBe(400);
    expect(aiRunner.executeRun).not.toHaveBeenCalled();
    aiRunner.executeRun.mockResolvedValue({ _id: id, status: 'queued', stdout: 'private' });
    expect(
      await (
        await action('ai-runner.runs', 'start', JSON.stringify({ ...launch, confirm: true }))
      ).json()
    ).toMatchObject({ success: true, data: { _id: id, status: 'queued' } });
    expect(aiRunner.executeRun).toHaveBeenCalledWith(
      expect.objectContaining({
        ...launch,
        type: 'inline',
        triggeredBy: 'manual',
      })
    );
  });

  it('allows Write to save a draft AutoFlow without allowing immediate launch', async () => {
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    managedToken.mockReturnValue({
      name: 'Writer',
      expiresAt: new Date('2099-01-01'),
      permissions: ['write'],
    });
    const id = 'b'.repeat(24);
    const flow = {
      name: 'Tests',
      items: [
        {
          name: 'Run tests',
          promptContent: 'Run tests',
          agentProfileId: id,
          workingDirectory: '/repo',
          timeout: 10,
        },
      ],
    };
    expect(
      (
        await action(
          'ai-runner.autoflows',
          'create',
          JSON.stringify({ ...flow, startImmediately: true })
        )
      ).status
    ).toBe(400);
    expect(
      (await action('ai-runner.autoflows', 'start', JSON.stringify({ id, confirm: true }))).status
    ).toBe(403);
    aiRunner.createAutoflow.mockResolvedValue({ status: 'draft' });
    expect((await action('ai-runner.autoflows', 'create', JSON.stringify(flow))).status).toBe(200);
    expect(aiRunner.createAutoflow).toHaveBeenCalledWith(
      expect.objectContaining({ startImmediately: false })
    );
  });

  it('keeps captured output out of Read responses and serves legacy output to Execute', async () => {
    const id = 'c'.repeat(24);
    aiRunner.getRunMetadata.mockResolvedValue({
      _id: id,
      status: 'completed',
      stdout: 'private',
      command: 'private',
      promptContent: 'private',
    });
    const metadata = await action('ai-runner.runs', 'get', JSON.stringify({ id }));
    const reply = await metadata.json();
    expect(reply.data).toEqual({ _id: id, status: 'completed' });
    expect(aiRunner.getRunMetadata).toHaveBeenCalledWith(id);
    const denied = await action('ai-runner.runs', 'output', JSON.stringify({ id }));
    expect(denied.status).toBe(403);
    expect(aiRunner.getRun).not.toHaveBeenCalled();

    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    managedToken.mockReturnValue({
      name: 'Runner',
      expiresAt: new Date('2099-01-01'),
      permissions: ['execute'],
    });
    aiRunner.getRun.mockResolvedValue({
      _id: id,
      status: 'completed',
      rawOutput: 'task finished\n',
    });
    const output = await action('ai-runner.runs', 'output', JSON.stringify({ id }));
    expect(await output.json()).toMatchObject({
      success: true,
      data: { id, status: 'completed', text: 'task finished\n' },
      meta: { nextCursor: null },
    });
  });

  it('requires Execute and explicit confirmation before requesting a reboot', async () => {
    expect((await action('system', 'reboot', '{"confirm":true}')).status).toBe(403);
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const row = { name: 'Operator', expiresAt: new Date('2099-01-01') };
    managedToken.mockReturnValue({ ...row, permissions: ['write'] });
    expect((await action('system', 'reboot', '{"confirm":true}')).status).toBe(403);
    managedToken.mockReturnValue({ ...row, permissions: ['execute'] });
    const catalog = await (await capabilities(request('capabilities'))).json();
    expect(catalog.data.resources).toContainEqual(
      expect.objectContaining({
        name: 'system',
        actions: [expect.objectContaining({ name: 'reboot', scope: 'execute' })],
      })
    );
    expect((await action('system', 'reboot', '{}')).status).toBe(400);
    expect((await action('system', 'reboot', '{"confirm":false}')).status).toBe(400);
    expect(reboot).not.toHaveBeenCalled();
    reboot.mockResolvedValue({ status: 'simulated' });
    expect(await (await action('system', 'reboot', '{"confirm":true}')).json()).toMatchObject({
      success: true,
      data: { status: 'simulated' },
    });
    expect(reboot).toHaveBeenCalledOnce();
    reboot.mockRejectedValue(new Error('sudo failed'));
    const failure = await action('system', 'reboot', '{"confirm":true}');
    expect(failure.status).toBe(500);
    expect(await failure.json()).toMatchObject({
      error: { code: 'INTERNAL_ERROR', message: 'Could not issue the reboot command.' },
    });
  });

  it('authenticates an expiring bearer token and marks responses private', async () => {
    const response = await session(request('session'));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toMatchObject({
      success: true,
      data: { scope: 'read', expiresAt: '2099-01-01T00:00:00.000Z' },
      meta: { apiVersion: 1, requestId: response.headers.get('x-request-id') },
    });
    vi.stubEnv('SERVERMON_CLI_TOKEN_EXPIRES_AT', '2000-01-01T00:00:00Z');
    expect((await session(request('session'))).status).toBe(401);
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    expect((await session(request('session'))).status).toBe(401);
  });

  it('rejects missing credentials, mixed credentials, and mismatched API versions', async () => {
    expect((await session(request('session', {}, ''))).status).toBe(401);
    expect((await session(request('session', { headers: { cookie: 'session=abc' } }))).status).toBe(
      401
    );
    expect(
      (await session(request('session', { headers: { 'x-servermon-cli-version': '2' } }))).status
    ).toBe(426);
  });

  it('gives an actionable error for expired, revoked, or invalid credentials', async () => {
    const response = await session(request('session', {}, 'servermon_pat_' + 'b'.repeat(43)));
    expect(response.status).toBe(401);
    const payload = await response.json();
    expect(payload.error.code).toBe('INVALID_TOKEN');
    expect(payload.error.message).toMatch(/invalid, expired, or revoked/i);
    expect(payload.error.message).toContain('auth login');
    expect(payload.error.message).toContain('SERVERMON_TOKEN');
  });

  it('separates Script Runner reads, metadata writes, and stop requests', async () => {
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const row = { name: 'Operator', expiresAt: new Date('2099-01-01') };
    const id = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const stop = JSON.stringify({ id });
    const patch = JSON.stringify({ id, title: 'Renamed' });
    managedToken.mockReturnValue({ ...row, permissions: ['read'] });
    scripts.status.mockResolvedValue({ online: true });
    scripts.schedule.mockResolvedValue({ enabled: false, nextRunAt: null });
    expect((await action('script-runner', 'status', '{}')).status).toBe(200);
    expect((await action('script-runner.scripts', 'schedule', stop)).status).toBe(200);
    expect((await action('script-runner.scripts', 'update', patch)).status).toBe(403);
    expect((await action('script-runner.runs', 'stop', stop)).status).toBe(403);
    managedToken.mockReturnValue({ ...row, permissions: ['write'] });
    expect((await action('script-runner.scripts', 'get', stop)).status).toBe(403);
    expect(
      (
        await action(
          'script-runner.scripts',
          'update',
          JSON.stringify({ id, source: 'private fixture' })
        )
      ).status
    ).toBe(400);
    expect(scripts.update).not.toHaveBeenCalled();
    scripts.update.mockResolvedValue({ id, updated: true });
    expect(await (await action('script-runner.scripts', 'update', patch)).json()).toMatchObject({
      success: true,
      data: { id, updated: true },
    });
    expect(scripts.update).toHaveBeenCalledExactlyOnceWith({ id, title: 'Renamed' });
    expect((await action('script-runner.runs', 'stop', stop)).status).toBe(403);
    managedToken.mockReturnValue({ ...row, permissions: ['execute'] });
    expect((await action('script-runner.scripts', 'update', patch)).status).toBe(403);
    scripts.stop.mockResolvedValue({
      id,
      status: 'running',
      stopRequestedAt: '2026-12-08T00:00:00.000Z',
    });
    expect(await (await action('script-runner.runs', 'stop', stop)).json()).toMatchObject({
      success: true,
      data: { id, status: 'running', stopRequestedAt: '2026-12-08T00:00:00.000Z' },
    });
    expect(scripts.stop).toHaveBeenCalledExactlyOnceWith(id);
    expect((await action('script-runner.runs', 'start', stop)).status).toBe(404);
  });

  it('publishes the RWX permission contract covering every action', async () => {
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    managedToken.mockReturnValue({
      name: 'Automation',
      expiresAt: new Date('2099-01-01'),
      permissions: ['read', 'write', 'execute'],
    });
    const catalog = await (await capabilities(request('capabilities'))).json();
    expect(catalog.data.permissions).toMatchObject({
      model: 'rwx',
      scopes: ['read', 'write', 'execute'],
      modules: expect.stringMatching(/no module has special permissions/i),
    });
    const scoped = new Set<string>();
    for (const resource of catalog.data.resources) {
      for (const action of resource.actions) {
        scoped.add(action.scope);
        expect(['read', 'write', 'execute']).toContain(action.scope);
      }
    }
    expect([...scoped].sort()).toEqual(['execute', 'read', 'write']);
  });

  it('publishes the action input schemas and validates against them', async () => {
    const response = await capabilities(request('capabilities'));
    expect(await response.json()).toMatchObject({
      data: {
        resources: expect.arrayContaining([
          expect.objectContaining({
            name: 'fleet.nodes',
            actions: expect.arrayContaining([
              expect.objectContaining({
                name: 'list',
                inputSchema: expect.objectContaining({
                  type: 'object',
                  properties: expect.objectContaining({
                    limit: expect.objectContaining({ maximum: 100 }),
                  }),
                }),
              }),
            ]),
          }),
        ]),
      },
    });
    expect((await action('fleet.nodes', 'list', '{"limit":101}')).status).toBe(400);
    expect((await action('fleet.nodes', 'list', '{"status":"bogus"}')).status).toBe(400);
    expect((await action('fleet.nodes', 'list', '{"bogus":true}')).status).toBe(400);
    expect((await action('fleet.nodes', 'list', ' '.repeat(129 * 1024))).status).toBe(413);
    expect(readers.list).not.toHaveBeenCalled();
  });

  it('keeps health and metrics state in successful results and paginates nodes', async () => {
    readers.health.mockReturnValue({ status: 'degraded' });
    readers.list.mockResolvedValue({ data: [], nextCursor: 'next' });
    readers.get.mockResolvedValue({ slug: 'node-1', metrics: null });
    expect(await (await action('system', 'health', '{}')).json()).toMatchObject({
      success: true,
      data: { status: 'degraded' },
    });
    expect(
      await (await action('fleet.nodes', 'list', '{"status":"offline"}')).json()
    ).toMatchObject({
      success: true,
      data: [],
      meta: { nextCursor: 'next' },
    });
    expect(readers.list).toHaveBeenCalledWith({ status: 'offline', limit: 50 });
    expect(
      await (await action('fleet.nodes', 'metrics', '{"slug":"node-1"}')).json()
    ).toMatchObject({
      success: true,
      data: { slug: 'node-1', metrics: null },
    });
    readers.get.mockResolvedValue(null);
    expect((await action('fleet.nodes', 'get', '{"slug":"node-1"}')).status).toBe(404);
    expect((await action('fleet.nodes', 'delete', '{}')).status).toBe(404);
  });

  it.each([
    ['python-environments', ['list', 'get']],
    ['disk', ['list', 'get', 'health']],
    ['processes', ['list', 'get', 'summary']],
  ])('discovers %s only with Read access', async (resource, actions) => {
    const catalog = await (await capabilities(request('capabilities'))).json();
    const entry = catalog.data.resources.find(({ name }: { name: string }) => name === resource);
    expect(entry?.actions).toEqual(
      actions.map((name) => expect.objectContaining({ name, scope: 'read' }))
    );

    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    managedToken.mockResolvedValue({
      name: 'Operator',
      expiresAt: new Date('2099-01-01'),
      permissions: ['write', 'execute'],
    });
    expect((await action(resource, 'list', 'not JSON')).status).toBe(403);
    expect(Object.values(inventory).every((reader) => reader.mock.calls.length === 0)).toBe(true);
    const deniedCatalog = await (await capabilities(request('capabilities'))).json();
    expect(deniedCatalog.data.resources.map(({ name }: { name: string }) => name)).not.toContain(
      resource
    );
  });

  it('validates monitoring inputs before reading and returns cursor and lookup results', async () => {
    inventory.apps.mockResolvedValue({ data: [{ slug: 'web' }], nextCursor: 'next' });
    expect(
      await (await action('apps', 'list', '{"status":"running","limit":1}')).json()
    ).toMatchObject({ success: true, data: [{ slug: 'web' }], meta: { nextCursor: 'next' } });
    expect(inventory.apps).toHaveBeenCalledWith({ status: 'running', limit: 1 });
    expect((await action('endpoints', 'list', '{"method":"BOGUS"}')).status).toBe(400);
    expect((await action('python-environments', 'get', '{"id":"bogus"}')).status).toBe(400);
    expect((await action('processes', 'get', '{"pid":"1e2"}')).status).toBe(400);
    expect(inventory.endpoints).not.toHaveBeenCalled();
    expect(inventory.environment).not.toHaveBeenCalled();
    expect(inventory.process).not.toHaveBeenCalled();
    inventory.process.mockResolvedValue({ pid: 100 });
    expect(await (await action('processes', 'get', '{"pid":100}')).json()).toMatchObject({
      success: true,
      data: { pid: 100 },
    });
    expect(inventory.process).toHaveBeenCalledExactlyOnceWith(100);
    inventory.disk.mockResolvedValue(null);
    const missing = await action('disk', 'get', '{"mount":"/missing"}');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: 'RECORD_NOT_FOUND' } });
  });

  it('discovers Script Runner reads with Read access and gates output with Execute', async () => {
    const id = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const catalog = await (await capabilities(request('capabilities'))).json();
    expect(catalog.data.resources.map((resource: { name: string }) => resource.name)).toEqual([
      'system',
      'fleet.nodes',
      'apps',
      'apps.operations',
      'endpoints',
      'python-environments',
      'disk',
      'processes',
      'script-runner',
      'script-runner.scripts',
      'script-runner.runs',
      'databases',
      'databases.backups',
      'databases.endpoints',
      'ai-runner',
      'ai-runner.runs',
      'ai-runner.profiles',
      'ai-runner.prompts',
      'ai-runner.prompt-templates',
      'ai-runner.workspaces',
      'ai-runner.schedules',
      'ai-runner.autoflows',
      'ai-runner.settings',
      'ai-runner.bundle',
      'servermon.updates',
    ]);
    scripts.list.mockResolvedValue({ data: [{ title: 'Disk usage' }], nextCursor: null });
    expect(await (await action('script-runner.scripts', 'list', '{}')).json()).toMatchObject({
      success: true,
      data: [{ title: 'Disk usage' }],
    });
    expect((await action('script-runner.scripts', 'run', '{}')).status).toBe(404);
    expect((await action('script-runner.runs', 'output', `{"id":"${id}"}`)).status).toBe(403);
    expect(scripts.start).not.toHaveBeenCalled();
  });

  it('gates script definitions behind Execute and validates create and partial edit inputs', async () => {
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const resource = 'script-runner.scripts';
    const id = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const draft = { title: 'Health check', language: 'python', cwd: '/tmp', source: 'print(1)' };
    const patch = { id, source: 'print(2)' };
    const row = { name: 'Operator', expiresAt: new Date('2099-01-01') };
    for (const permissions of [['read'], ['write']]) {
      managedToken.mockReturnValue({ ...row, permissions });
      expect((await action(resource, 'source', JSON.stringify({ id }))).status).toBe(403);
      expect((await action(resource, 'create', JSON.stringify(draft))).status).toBe(403);
      expect((await action(resource, 'edit', JSON.stringify(patch))).status).toBe(403);
    }
    expect(scripts.source).not.toHaveBeenCalled();
    expect(scripts.create).not.toHaveBeenCalled();
    expect(scripts.edit).not.toHaveBeenCalled();

    managedToken.mockReturnValue({ ...row, permissions: ['execute'] });
    const catalog = await (await capabilities(request('capabilities'))).json();
    expect(
      catalog.data.resources.find(({ name }: { name: string }) => name === resource)
    ).toMatchObject({
      actions: expect.arrayContaining(
        ['source', 'create', 'edit', 'delete'].map((name) =>
          expect.objectContaining({ name, scope: 'execute' })
        )
      ),
    });
    expect(
      (await action(resource, 'edit', JSON.stringify({ id, title: 'Metadata only' }))).status
    ).toBe(400);
    expect((await action(resource, 'edit', JSON.stringify({ id, source: '' }))).status).toBe(400);
    expect(
      (await action(resource, 'create', JSON.stringify({ ...draft, unexpected: true }))).status
    ).toBe(400);
    scripts.create.mockResolvedValue({ id, title: draft.title });
    const created = await action(resource, 'create', JSON.stringify(draft));
    expect(created.status).toBe(201);
    expect((await created.json()).data).toEqual({ id, title: draft.title });
    expect(scripts.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(draft));

    scripts.edit.mockResolvedValue({ id, updated: true });
    expect((await action(resource, 'edit', JSON.stringify(patch))).status).toBe(200);
    expect(scripts.edit).toHaveBeenCalledExactlyOnceWith(patch);
    scripts.source.mockResolvedValueOnce({ id, source: patch.source }).mockResolvedValueOnce(null);
    const read = await action(resource, 'source', JSON.stringify({ id }));
    expect(read.headers.get('cache-control')).toBe('private, no-store');
    expect((await read.json()).data).toEqual(patch);
    expect((await action(resource, 'source', JSON.stringify({ id }))).status).toBe(404);
  });

  it('organizes endpoint mutations and history under the RWX contract', async () => {
    const id = 'a1b2c3d4e5f6a1b2c3d4e5f6';
    const readCatalog = await (await capabilities(request('capabilities'))).json();
    expect(
      readCatalog.data.resources.find(({ name }: { name: string }) => name === 'endpoints')
    ).toMatchObject({
      actions: [
        expect.objectContaining({ name: 'list', scope: 'read' }),
        expect.objectContaining({ name: 'get', scope: 'read' }),
        expect.objectContaining({ name: 'logs', scope: 'read' }),
      ],
    });

    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const row = { name: 'Operator', expiresAt: new Date('2099-01-01') };
    managedToken.mockReturnValue({ ...row, permissions: ['read'] });
    expect(
      (await action('endpoints', 'output', `{"slug":"web","executionId":"${id}"}`)).status
    ).toBe(403);
    expect(endpoints.output).not.toHaveBeenCalled();

    managedToken.mockReturnValue({ ...row, permissions: ['write'] });
    expect(
      (await action('endpoints', 'create', '{"name":"X","method":"BREW","endpointType":"script"}'))
        .status
    ).toBe(400);
    expect((await action('endpoints', 'create', '{"method":"POST"}')).status).toBe(400);
    expect((await action('endpoints', 'update', '{"slug":"web"}')).status).toBe(400);
    expect(endpoints.create).not.toHaveBeenCalled();
    endpoints.create.mockResolvedValue({ data: { slug: 'web' } });
    expect(
      await (
        await action(
          'endpoints',
          'create',
          '{"name":"Web","method":"POST","endpointType":"script","scriptContent":"echo hi"}'
        )
      ).json()
    ).toMatchObject({ success: true, data: { slug: 'web' } });
    expect(endpoints.create).toHaveBeenCalledExactlyOnceWith({
      name: 'Web',
      method: 'POST',
      endpointType: 'script',
      scriptContent: 'echo hi',
    });
    endpoints.update.mockResolvedValue({ data: { slug: 'web' } });
    expect(
      await (await action('endpoints', 'update', '{"slug":"web","enabled":false}')).json()
    ).toMatchObject({ success: true });
    expect(endpoints.update).toHaveBeenCalledExactlyOnceWith({ slug: 'web', enabled: false });
    endpoints.enable.mockResolvedValue({ data: { slug: 'web', enabled: true } });
    expect(await (await action('endpoints', 'enable', '{"slug":"web"}')).json()).toMatchObject({
      success: true,
      data: { enabled: true },
    });
    endpoints.disable.mockResolvedValue({ data: { slug: 'web', enabled: false } });
    expect(await (await action('endpoints', 'disable', '{"slug":"web"}')).json()).toMatchObject({
      data: { enabled: false },
    });
    endpoints.duplicate.mockResolvedValue({ data: { slug: 'web-copy' } });
    expect(await (await action('endpoints', 'duplicate', '{"slug":"web"}')).json()).toMatchObject({
      data: { slug: 'web-copy' },
    });
    endpoints.duplicate.mockResolvedValue(null);
    expect((await action('endpoints', 'duplicate', '{"slug":"ghost"}')).status).toBe(404);

    managedToken.mockReturnValue({ ...row, permissions: ['execute'] });
    const executeCatalog = await (await capabilities(request('capabilities'))).json();
    expect(executeCatalog.data.permissions.confirmation).toContain('endpoints.delete');
    expect(
      executeCatalog.data.resources
        .find(({ name }: { name: string }) => name === 'endpoints')
        .actions.find(({ name }: { name: string }) => name === 'delete')
    ).toMatchObject({ scope: 'execute', confirmation: true });
    expect((await action('endpoints', 'delete', '{"slug":"web"}')).status).toBe(400);
    endpoints.delete.mockResolvedValue({ slug: 'web', deleted: true });
    expect(
      await (await action('endpoints', 'delete', '{"slug":"web","confirm":true}')).json()
    ).toMatchObject({ success: true, data: { slug: 'web', deleted: true } });
    endpoints.output.mockResolvedValue({ id: 'log-1', slug: 'web', stdout: 'out' });
    expect(
      await (await action('endpoints', 'output', `{"slug":"web","executionId":"${id}"}`)).json()
    ).toMatchObject({ success: true, data: { id: 'log-1' } });
    expect(endpoints.output).toHaveBeenCalledExactlyOnceWith('web', id);
    endpoints.output.mockResolvedValue(null);
    expect(
      (await action('endpoints', 'output', `{"slug":"web","executionId":"${id}"}`)).status
    ).toBe(404);
  });

  it('requires Execute to read script run output', async () => {
    const id = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const row = { name: 'Operator', expiresAt: new Date('2099-01-01') };
    managedToken.mockReturnValue({ ...row, permissions: ['read'] });
    const catalog = await (await capabilities(request('capabilities'))).json();
    const runsEntry = catalog.data.resources.find(
      ({ name }: { name: string }) => name === 'script-runner.runs'
    );
    expect(
      runsEntry?.actions
        .map((entry: { name: string; scope: string }) => entry)
        .filter((entry: { name: string }) => entry.name === 'output')
    ).toEqual([]);
    expect((await action('script-runner.runs', 'output', JSON.stringify({ id }))).status).toBe(403);
    expect(scripts.output).not.toHaveBeenCalled();

    managedToken.mockReturnValue({ ...row, permissions: ['execute'] });
    expect((await action('script-runner.runs', 'output', '{"bogus":true}')).status).toBe(400);
    expect(scripts.output).not.toHaveBeenCalled();
    scripts.output.mockResolvedValue({
      data: { id, status: 'succeeded', truncated: false, entries: [] },
      nextCursor: null,
    });
    expect(
      await (
        await action('script-runner.runs', 'output', JSON.stringify({ id, cursor: '2048' }))
      ).json()
    ).toMatchObject({
      success: true,
      data: { id, status: 'succeeded', entries: [] },
      meta: { nextCursor: null },
    });
    expect(scripts.output).toHaveBeenCalledExactlyOnceWith(id, 2048);
    scripts.output.mockResolvedValue(null);
    expect((await action('script-runner.runs', 'output', JSON.stringify({ id }))).status).toBe(404);
  });

  it('reports the combined grants and requires Read for reads and resource discovery', async () => {
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const row = { name: 'Automation', expiresAt: new Date('2099-01-01') };
    managedToken.mockReturnValue({ ...row, permissions: ['write', 'execute'] });
    expect(await (await session(request('session'))).json()).toMatchObject({
      data: { permissions: ['write', 'execute'] },
    });
    const catalog = await (await capabilities(request('capabilities'))).json();
    const actions = catalog.data.resources.flatMap(
      (entry: { actions: { scope: string }[] }) => entry.actions
    );
    expect(actions.map((entry: { scope: string }) => entry.scope)).not.toContain('read');
    expect((await action('system', 'health', '{}')).status).toBe(403);
    expect((await action('script-runner.runs', 'list', '{}')).status).toBe(403);
    expect(readers.health).not.toHaveBeenCalled();
    expect(scripts.runs).not.toHaveBeenCalled();

    managedToken.mockReturnValue({ ...row, permissions: ['read', 'write', 'execute'] });
    readers.health.mockReturnValue({ status: 'ok' });
    expect(await (await session(request('session'))).json()).toMatchObject({
      data: { scope: 'read write execute', permissions: ['read', 'write', 'execute'] },
    });
    expect((await action('system', 'health', '{}')).status).toBe(200);

    managedToken.mockReturnValue(row);
    expect(await (await session(request('session'))).json()).toMatchObject({
      data: { scope: 'read', permissions: ['read'] },
    });
  });

  it('authorizes each action permission independently', () => {
    const write = { permissions: ['write'] as const };
    const execute = { permissions: ['execute'] as const };
    const combined = {
      permissions: ['read', 'write', 'execute'] as const,
    };
    expect(canUseCliScope(write, 'write')).toBe(true);
    expect(canUseCliScope(write, 'execute')).toBe(false);
    expect(canUseCliScope(execute, 'execute')).toBe(true);
    expect(canUseCliScope(execute, 'write')).toBe(false);
    expect(canUseCliScope(combined, 'read')).toBe(true);
    expect(canUseCliScope(combined, 'write')).toBe(true);
    expect(canUseCliScope(combined, 'execute')).toBe(true);
  });

  it('validates Script Runner IDs and run filters and reports missing runs', async () => {
    const id = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    scripts.runs.mockResolvedValue({ data: [], nextCursor: null });
    scripts.run.mockResolvedValue(null);
    expect((await action('script-runner.runs', 'list', '{"status":"unknown"}')).status).toBe(400);
    expect(
      (
        await action(
          'script-runner.runs',
          'list',
          JSON.stringify({ scriptId: id, status: 'failed' })
        )
      ).status
    ).toBe(200);
    expect(scripts.runs).toHaveBeenCalledWith({ scriptId: id, status: 'failed', limit: 50 });
    expect((await action('script-runner.scripts', 'get', '{"id":"bad"}')).status).toBe(400);
    expect((await action('script-runner.runs', 'get', JSON.stringify({ id }))).status).toBe(404);
  });

  it('requires Execute and explicit confirmation before queueing app operations', async () => {
    const slug = JSON.stringify({ slug: 'web', confirm: true });
    expect((await action('apps', 'deploy', slug)).status).toBe(403);
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const row = { name: 'Operator', expiresAt: new Date('2099-01-01') };
    managedToken.mockReturnValue({ ...row, permissions: ['read'] });
    expect((await action('apps', 'deploy', slug)).status).toBe(403);
    expect(apps.enqueue).not.toHaveBeenCalled();
    const readCatalog = await (await capabilities(request('capabilities'))).json();
    expect(
      readCatalog.data.resources.find(({ name }: { name: string }) => name === 'apps')
    ).toMatchObject({
      actions: [
        expect.objectContaining({ name: 'list', scope: 'read' }),
        expect.objectContaining({ name: 'get', scope: 'read' }),
      ],
    });
    expect(
      readCatalog.data.resources.find(({ name }: { name: string }) => name === 'apps.operations')
    ).toMatchObject({ actions: [expect.objectContaining({ name: 'get', scope: 'read' })] });

    managedToken.mockReturnValue({ ...row, permissions: ['execute'] });
    const executeCatalog = await (await capabilities(request('capabilities'))).json();
    expect(
      executeCatalog.data.resources.find(({ name }: { name: string }) => name === 'apps')
    ).toMatchObject({
      actions: ['deploy', 'rollback', 'delete'].map((name) =>
        expect.objectContaining({ name, scope: 'execute' })
      ),
    });
    expect(
      executeCatalog.data.resources.some(({ name }: { name: string }) => name === 'apps.operations')
    ).toBe(false);

    expect((await action('apps', 'deploy', '{"slug":"web"}')).status).toBe(400);
    expect((await action('apps', 'deploy', '{"confirm":true}')).status).toBe(400);
    expect((await action('apps', 'deploy', '{"slug":"web","confirm":false}')).status).toBe(400);
    expect(apps.enqueue).not.toHaveBeenCalled();

    apps.enqueue.mockResolvedValue({
      data: {
        operation: {
          id: 'op_c16587f2-d387-4a94-a773-2d44ebe53827',
          status: 'queued',
          phase: 'queued',
        },
      },
    });
    expect(await (await action('apps', 'deploy', slug)).json()).toMatchObject({
      success: true,
      data: { operation: { id: 'op_c16587f2-d387-4a94-a773-2d44ebe53827', status: 'queued' } },
    });
    expect(apps.enqueue).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ tokenName: 'Operator' }),
      { type: 'deploy', slug: 'web' }
    );
    expect((await action('apps', 'bogus', slug)).status).toBe(404);
  });

  it('queues app rollbacks with a release target and deletes with confirmation', async () => {
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const row = { name: 'Operator', expiresAt: new Date('2099-01-01') };
    managedToken.mockReturnValue({ ...row, permissions: ['execute'] });
    apps.enqueue.mockResolvedValue({
      data: { operation: { id: 'op-1', status: 'queued', phase: 'queued' } },
    });
    const release = '20261208-101500-abc123';
    expect((await action('apps', 'rollback', '{"slug":"web","confirm":true}')).status).toBe(400);
    expect(
      await (
        await action(
          'apps',
          'rollback',
          JSON.stringify({ slug: 'web', releaseId: release, confirm: true })
        )
      ).json()
    ).toMatchObject({ success: true, data: { operation: { id: 'op-1' } } });
    expect(apps.enqueue).toHaveBeenLastCalledWith(
      expect.objectContaining({ tokenName: 'Operator' }),
      {
        type: 'rollback',
        slug: 'web',
        releaseId: release,
      }
    );
    expect(
      await (await action('apps', 'delete', '{"slug":"web","confirm":true}')).json()
    ).toMatchObject({ success: true, data: { operation: { id: 'op-1' } } });
    expect(apps.enqueue).toHaveBeenLastCalledWith(expect.anything(), {
      type: 'delete',
      slug: 'web',
    });
  });

  it('reports app operation status and missing operations', async () => {
    const id = 'op_c16587f2-d387-4a94-a773-2d44ebe53827';
    expect((await action('apps.operations', 'get', '{"id":"bogus"}')).status).toBe(400);
    expect(apps.operation).not.toHaveBeenCalled();
    const zero = 'op_00000000-0000-0000-0000-000000000000';
    expect((await action('apps.operations', 'get', JSON.stringify({ id: zero }))).status).toBe(404);
    expect(apps.operation).toHaveBeenCalledExactlyOnceWith(zero);
    apps.operation.mockResolvedValue({ id, status: 'running', phase: 'building' });
    expect(
      await (await action('apps.operations', 'get', JSON.stringify({ id }))).json()
    ).toMatchObject({ success: true, data: { id, status: 'running', phase: 'building' } });
  });

  it('requires Execute and confirmation before starting or rerunning scripts', async () => {
    const id = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const start = JSON.stringify({ scriptId: id, confirm: true });
    expect((await action('script-runner.scripts', 'start', start)).status).toBe(403);
    expect((await action('script-runner.scripts', 'start', start)).status).toBe(403);
    expect(scripts.start).not.toHaveBeenCalled();
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const row = { name: 'Operator', expiresAt: new Date('2099-01-01') };
    managedToken.mockReturnValue({ ...row, permissions: ['read'] });
    const catalog = await (await capabilities(request('capabilities'))).json();
    expect(
      catalog.data.resources
        .find(({ name }: { name: string }) => name === 'script-runner.scripts')
        .actions.map((entry: { name: string }) => entry.name)
    ).toEqual(['list', 'get', 'schedule']);
    managedToken.mockReturnValue({ ...row, permissions: ['execute'] });
    const executeCatalog = await (await capabilities(request('capabilities'))).json();
    expect(executeCatalog.data.permissions.confirmation).toContain('script-runner.runs rerun');
    expect(
      executeCatalog.data.resources
        .find(({ name }: { name: string }) => name === 'script-runner.runs')
        .actions.find(({ name }: { name: string }) => name === 'rerun')
    ).toMatchObject({ scope: 'execute', confirmation: true });
    expect((await action('script-runner.scripts', 'start', '{"confirm":true}')).status).toBe(400);
    expect((await action('script-runner.scripts', 'start', `{"scriptId":"${id}"}`)).status).toBe(
      400
    );
    expect(scripts.start).not.toHaveBeenCalled();
    scripts.start.mockResolvedValue({ data: { run: { id: 'run-1', status: 'queued' } } });
    expect(await (await action('script-runner.scripts', 'start', start)).json()).toMatchObject({
      success: true,
      data: { run: { id: 'run-1', status: 'queued' } },
    });
    expect(scripts.start).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ tokenName: 'Operator' }),
      id
    );
    scripts.rerun.mockResolvedValue({ data: { run: { id: 'run-2', status: 'queued' } } });
    expect(
      await (
        await action('script-runner.runs', 'rerun', `{"rerunOf":"${id}","confirm":true}`)
      ).json()
    ).toMatchObject({ success: true, data: { run: { id: 'run-2' } } });
    expect(scripts.rerun).toHaveBeenCalledExactlyOnceWith(expect.anything(), id);
    scripts.deleteScript.mockResolvedValue({ id, deleted: true });
    expect(
      await (
        await action('script-runner.scripts', 'delete', `{"id":"${id}","confirm":true}`)
      ).json()
    ).toMatchObject({ success: true, data: { id, deleted: true } });
    scripts.deleteScript.mockResolvedValue(null);
    expect(
      (await action('script-runner.scripts', 'delete', `{"id":"${id}","confirm":true}`)).status
    ).toBe(404);
  });

  it('updates and removes script schedules with Write access', async () => {
    const id = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    expect((await action('script-runner.schedules', 'update', '{"enabled":true}')).status).toBe(
      403
    );
    vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', '');
    const row = { name: 'Operator', expiresAt: new Date('2099-01-01') };
    managedToken.mockReturnValue({ ...row, permissions: ['execute'] });
    expect(
      (
        await action(
          'script-runner.schedules',
          'update',
          `{"id":"${id}","enabled":true,"intervalMinutes":30}`
        )
      ).status
    ).toBe(403);
    expect(scripts.updateSchedule).not.toHaveBeenCalled();
    managedToken.mockReturnValue({ ...row, permissions: ['write'] });
    expect(
      (await action('script-runner.schedules', 'update', `{"id":"${id}","enabled":true}`)).status
    ).toBe(400);
    expect(
      (
        await action(
          'script-runner.schedules',
          'update',
          `{"id":"${id}","enabled":true,"intervalMinutes":7}`
        )
      ).status
    ).toBe(400);
    expect(
      (
        await action(
          'script-runner.schedules',
          'update',
          `{"id":"${id}","enabled":true,"intervalMinutes":30}`
        )
      ).status
    ).toBe(404);
    expect(scripts.updateSchedule).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ tokenName: 'Operator' }),
      id,
      { intervalMinutes: 30 },
      true
    );
    expect(
      (
        await action(
          'script-runner.schedules',
          'update',
          `{"id":"${id}","enabled":true,"calendar":{"frequency":"daily","time":"04:30","timeZone":"UTC"}}`
        )
      ).status
    ).toBe(404);
    expect(scripts.updateSchedule).toHaveBeenLastCalledWith(
      expect.anything(),
      id,
      {
        calendar: { frequency: 'daily', time: '04:30', timeZone: 'UTC' },
      },
      true
    );
    scripts.deleteSchedule.mockResolvedValue({ id, deleted: true });
    expect(
      await (
        await action('script-runner.schedules', 'delete', `{"id":"${id}","confirm":true}`)
      ).json()
    ).toMatchObject({ success: true, data: { id, deleted: true } });
    expect(scripts.deleteSchedule).toHaveBeenCalledExactlyOnceWith(id);
  });
});
