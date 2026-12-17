import { executePreview } from './preview';
import { DiscoveryError } from './discovery';
import type { DatabaseTemplateId } from '@/modules/databases/types';
import { fleetDatabaseView } from './hubInventory';
import { requireDatabaseAccess } from './access';
import { parseRemote } from './remoteResponse';
import { hostname as machineName } from 'node:os';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import { createLogger } from '@/lib/logger';
import NodeModel from '@/models/Node';
import ManagedDatabase from '@/models/ManagedDatabase';
import { actionSchema, enqueue, startJobs } from './jobs';
import {
  createManagedDatabase,
  databasePort,
  CreateManagedDatabaseSchema,
  hostname,
  listManagedDatabases,
  mapManagedDatabaseToDTO,
} from './service';
import {
  checkGatewayPort,
  configureEndpointSrv,
  connectedNodes,
  gatewayEnabled,
  listEndpoints,
  publishEndpoint,
  preflightEndpoint,
  openEndpointFirewall,
  remoteDatabase,
  revokeEndpoint,
  startGateway,
} from './gateway';
import { getDatabasesRoot } from './templates';
import { dataRootMessage } from '@/modules/databases/storage';
import { engineInput, DatabaseFault, inspect, requireState, StorageFault } from './runtime';
import { readCa } from './engine';
import { checkBackupStorage, listBackups } from './backup';
import {
  scheduleSetup,
  setupStatuses,
  cancelSetup,
  endpointOptions,
  processSetups,
  type SetupPlan,
} from './setup';
import User from '@/models/User';
import { databaseActor } from './auth';

const log = createLogger('api:databases');
const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const target = z.union([objectId, z.literal('hub')]);
const operation = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list') }),
  z
    .object({ kind: z.literal('port'), port: z.number().int().min(1).max(65535).optional() })
    .strict(),
  z.object({
    kind: z.literal('create'),
    body: CreateManagedDatabaseSchema,
    needsBackup: z.boolean().optional(),
  }),
  z.object({ kind: z.literal('detail'), id: objectId }),
  z.object({
    kind: z.literal('job'),
    id: objectId,
    command: actionSchema,
    key: z.uuid(),
    revision: z.number().int().positive().optional(),
  }),
]);
const envelope = z.object({ actor: objectId, op: operation });
// A new Fleet token invalidates the previous automated enrollment.
const enrollmentFilter = {
  $or: [
    { databaseHosting: { $exists: false } },
    {
      'databaseHosting.enabled': true,
      $expr: {
        $eq: [
          { $ifNull: ['$pairingIssuedAt', null] },
          { $ifNull: ['$databaseHosting.pairingIssuedAt', null] },
        ],
      },
    },
  ],
};
export async function authorizeNode(nodeId: string) {
  await connectDB();
  return !!(await NodeModel.exists({
    ...enrollmentFilter,
    _id: objectId.parse(nodeId),
    status: { $in: ['online', 'degraded'] },
    lastSeen: { $gte: new Date(Date.now() - 180000) },
    pairingVerifiedAt: { $ne: null },
    'maintenance.enabled': { $ne: true },
  }));
}
async function execute(input: unknown, owner: 'local' | 'fleet') {
  const { actor, op } = envelope.parse(input);
  await connectDB();
  if (op.kind === 'port')
    return { ...(await databasePort(op.port)), defaultDataRoot: getDatabasesRoot() };
  if (op.kind === 'list')
    return { databases: await listManagedDatabases(owner), defaultDataRoot: getDatabasesRoot() };
  if (op.kind === 'create') {
    if (op.needsBackup)
      await checkBackupStorage().catch(() => {
        throw new DatabaseFault(
          'Configure encrypted backup storage on the deployment host before publishing.'
        );
      });
    return { database: await createManagedDatabase(op.body, owner, actor) };
  }
  const localDetail = owner === 'local' && op.kind === 'detail';
  const db = await ManagedDatabase.findOne({
    _id: op.id,
    owner: localDetail ? { $in: ['local', 'fleet'] } : owner,
  });
  requireState(db, 'No managed database on this target', 404);
  if (op.kind === 'job') return enqueue(db, op.command, actor, op.key, op.revision);
  const backups = await listBackups(op.id).catch(() => null);
  return {
    database:
      localDetail && db.owner === 'fleet'
        ? fleetDatabaseView(mapManagedDatabaseToDTO(db))
        : mapManagedDatabaseToDTO(db),
    backups,
    ca: db.lastDeployedAt ? await readCa(engineInput(db)).catch(() => null) : null,
  };
}
export async function resolveTarget(id: string) {
  await connectDB();
  const db = await ManagedDatabase.findOne({
    _id: objectId.parse(id),
    owner: process.env.SERVERMON_DB_NODE_ID ? 'fleet' : 'local',
    status: 'running',
    sslMode: 'require',
    bindAddress: '127.0.0.1',
    publicRoute: false,
    restoring: { $ne: true },
    retiredAt: { $exists: false },
  });
  if (
    !db?.containerId ||
    !db.observed?.healthy ||
    !Number.isFinite(Date.parse(db.observed.checkedAt)) ||
    !(Date.parse(db.observed.checkedAt) <= Date.now()) ||
    (db.operation &&
      ['queued', 'running', 'interrupted'].includes(db.operation.state) &&
      ['transfer', 'purge', 'retire', 'stop', 'deploy', 'restart', 'renew'].includes(
        db.operation.action
      )) ||
    Date.now() - Date.parse(db.observed.checkedAt) > 180000 ||
    !db.observed.expiresAt ||
    !(Date.parse(db.observed.expiresAt) > Date.now()) ||
    !db.lastBackupAt ||
    !(await inspect(db))?.State.Running
  )
    return null;
  return { port: db.port, host: db.host, engine: db.templateId, ca: await readCa(db) };
}
// Older nodes strip unknown fields. Use a separate envelope for custom storage
// so an unupgraded node rejects it instead of writing to the default disk.
export async function executeFleetOperation(input: unknown) {
  // A separate envelope fails closed on nodes without preview support.
  if (input && typeof input === 'object' && 'preview' in input)
    return executePreview(input.preview, 'fleet');
  const custom = z.object({ storageOperation: envelope }).safeParse(input);
  if (!custom.success) return execute(input, 'fleet');
  try {
    return await execute(custom.data.storageOperation, 'fleet');
  } catch (error) {
    if (error instanceof StorageFault) return { storageUnavailable: true };
    throw error;
  }
}

async function dispatchFleet(nodeId: string, actor: string, op: z.infer<typeof operation>) {
  const root =
    op.kind === 'create'
      ? op.body.dataRoot
      : op.kind === 'job' && op.command.action === 'restore'
        ? op.command.dataRoot
        : undefined;
  const result = await remoteDatabase(
    nodeId,
    root ? { storageOperation: { actor, op } } : { actor, op }
  );
  if (root && z.object({ storageUnavailable: z.literal(true) }).safeParse(result).success)
    throw new StorageFault();
  const parsed = parseRemote(op, result);
  if (root && op.kind === 'create')
    requireState(
      'database' in parsed &&
        parsed.database.dataPath === root + '/' + parsed.database.id + '/data',
      'Unexpected storage location reported by database host',
      502
    );
  return parsed;
}
async function setupOperation(
  { nodeId, actor, localPort }: SetupPlan,
  op: z.infer<typeof operation>
) {
  if (nodeId === 'hub') return execute({ actor, op }, 'local');
  requireState(
    !(await NodeModel.exists({ _id: nodeId, 'proxyRules.localPort': localPort })),
    'Remove the conflicting Fleet proxy rule before deployment.'
  );
  return dispatchFleet(nodeId, actor, op);
}

export function startDatabases() {
  startGateway(executeFleetOperation, resolveTarget, authorizeNode);
  startJobs(runDatabaseSetups);
}
export async function runDatabaseSetups() {
  if (!gatewayEnabled()) return;
  await processSetups({
    hasEndpoint: (job) => listEndpoints().some((e) => e.id === job.id && e.nodeId === job.nodeId),
    async read(job) {
      const { nodeId, id, actor } = job;
      if (!job.cli) {
        requireDatabaseAccess(actor, 'operate');
        requireDatabaseAccess(actor, 'publish');
        requireState(
          await User.exists({ _id: actor, isActive: true, role: 'admin' }),
          'The administrator who requested setup is no longer active.'
        );
      }
      if (
        nodeId !== 'hub' &&
        (!connectedNodes().includes(nodeId) || !(await authorizeNode(nodeId)))
      )
        return;
      const result = await setupOperation(job, { kind: 'detail', id });
      requireState('database' in result, 'Missing database on deployment host');
      return result.database;
    },
    async enqueue(job, action, key, revision) {
      await setupOperation(job, { kind: 'job', id: job.id, key, revision, command: { action } });
    },
    async publish(job) {
      const { nodeId, id, host, engine, endpoint, localPort } = job;
      await checkForwarding(nodeId, id, job.actor);
      await publishEndpoint(
        { nodeId, id, host, engine, ...endpoint },
        nodeId === 'hub' ? localPort : undefined
      );
    },
  });
}
const networkAction = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('publish'),
      manageFirewall: z.boolean().optional(),
      tlsMode: z.enum(['letsencrypt', 'private']).default('letsencrypt'),
      host: hostname,
      port: z.number().int().min(1024).max(65535).optional(),
      srv: z.enum(['manual', 'cloudflare']).optional(),
      allowAll: z.boolean().optional(),
      cidrs: z.array(z.union([z.cidrv4(), z.cidrv6()])).max(64),
    })
    .refine(({ allowAll, cidrs }) => (allowAll === true ? cidrs.length === 0 : cidrs.length > 0)),
  z.object({
    action: z.literal('gateway-port'),
    port: z.number().int().min(1024).max(65535).optional(),
  }),
  z.object({
    action: z.literal('open-firewall'),
    port: z.number().int().min(1024).max(65535),
    cidrs: z.array(z.union([z.cidrv4(), z.cidrv6()])).max(64),
    allowAll: z.boolean().optional(),
  }),
  z.object({ action: z.literal('configure-srv'), srv: z.enum(['manual', 'cloudflare']) }),
  z.object({ action: z.literal('revoke') }),
  z.object({ action: z.literal('cancel-setup') }),
]);
type Mode = 'port' | 'list' | 'detail' | 'create' | 'action' | 'deploy' | 'retire' | 'configure';
async function checkForwarding(nodeId: string, id: string, actor: string) {
  if (nodeId === 'hub') return;
  const op = { kind: 'detail', id } as const;
  const detail = parseRemote(op, await remoteDatabase(nodeId, { actor, op }));
  requireState('database' in detail, 'Missing target');
  requireState(
    !(await NodeModel.exists({ _id: nodeId, 'proxyRules.localPort': detail.database.port })),
    'Remove conflicting Fleet proxy rules before deployment or publication'
  );
  return detail.database.templateId;
}
export async function manage(request: Request, mode: Mode, instance?: string, cliActor?: string) {
  try {
    const actor = cliActor ?? (await databaseActor(request));
    const nodeId = target.parse(new URL(request.url).searchParams.get('nodeId') ?? 'hub');
    const id = instance === undefined ? undefined : objectId.parse(instance);
    const body = ['create', 'action', 'configure', 'port'].includes(mode)
      ? z.record(z.string(), z.unknown()).parse(await request.json())
      : {};
    if (mode === 'port' && body.action === 'gateway-port') {
      const probe = z
        .strictObject({
          action: z.literal('gateway-port'),
          templateId: z.enum(['mongo', 'postgres', 'mysql']),
          hostPort: z.number().int().min(1).max(65535),
          port: z.number().int().min(1024).max(65535).optional(),
        })
        .parse(body);
      if (!cliActor) requireDatabaseAccess(actor, 'publish');
      requireState(gatewayEnabled(), 'Configure gateway bind address on hub', 503);
      if (nodeId !== 'hub')
        requireState(
          connectedNodes().includes(nodeId) && (await authorizeNode(nodeId)),
          'Fleet node is offline or unavailable',
          503
        );
      return NextResponse.json(
        await checkGatewayPort(
          probe.templateId,
          probe.port,
          nodeId === 'hub' ? probe.hostPort : undefined
        ),
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const network = mode === 'action' ? networkAction.safeParse(body) : null;
    if (network?.success && id) {
      if (!cliActor) requireDatabaseAccess(actor, 'publish');
      let localEngine: DatabaseTemplateId | undefined;
      let localPort: number | undefined;
      if (nodeId === 'hub') {
        await connectDB();
        const local = await ManagedDatabase.findOne({ _id: id });
        localEngine = local?.templateId;
        localPort = local?.port;
        requireState(local?.owner !== 'fleet', 'Manage this database on its Fleet hub', 403);
      }
      if (network.data.action === 'cancel-setup') {
        await cancelSetup(nodeId, id);
        return NextResponse.json({ cancelled: true });
      }
      if (network.data.action === 'revoke') {
        await revokeEndpoint(nodeId, id);
        log.info('Database endpoint revoked', { id, nodeId, actor });
        return NextResponse.json({ revoked: true });
      }
      if (!cliActor && network.data.action !== 'gateway-port') await databaseActor(request, true);
      requireState(gatewayEnabled(), 'Configure gateway bind address on hub', 503);
      if (nodeId !== 'hub')
        requireState(await authorizeNode(nodeId), 'Fleet target unavailable', 503);
      const engine = localEngine ?? (await checkForwarding(nodeId, id, actor));
      requireState(engine, 'Database not found on this target', 404);
      if (network.data.action === 'gateway-port') {
        return NextResponse.json(await checkGatewayPort(engine, network.data.port, localPort), {
          headers: { 'Cache-Control': 'no-store' },
        });
      }
      if (network.data.action === 'open-firewall') {
        const { port, cidrs, allowAll } = network.data;
        const endpoint = await openEndpointFirewall(nodeId, id, port, cidrs, allowAll);
        log.info('Database UFW rules applied', { id, nodeId, actor, port, allowAll: !!allowAll });
        return NextResponse.json({ endpoint });
      }
      if (network.data.action === 'configure-srv') {
        const endpoint = await configureEndpointSrv(nodeId, id, engine, network.data.srv);
        log.info('Database discovery configured', { id, nodeId, actor, mode: network.data.srv });
        return NextResponse.json({ endpoint });
      }
      const pending = (await setupStatuses(nodeId, [id])).get(id);
      requireState(
        !pending || pending.stage === 'failed',
        'Wait for automatic setup or cancel publication first.'
      );
      const endpoint = await publishEndpoint({ nodeId, id, ...network.data, engine }, localPort);
      if (pending)
        await cancelSetup(nodeId, id).catch(() =>
          log.warn('Unable to clear previous setup failure', { id, nodeId })
        );
      log.info('Database endpoint published', { id, nodeId, actor, allowAll: !!endpoint.allowAll });
      return NextResponse.json({ endpoint });
    }
    const endpoint =
      mode === 'create' && body.endpoint !== undefined
        ? endpointOptions.parse(body.endpoint)
        : undefined;
    const op = operation.parse(
      mode === 'port'
        ? { ...body, kind: 'port' }
        : mode === 'create'
          ? { kind: mode, body, ...(endpoint ? { needsBackup: true } : {}) }
          : mode === 'list' || mode === 'detail'
            ? { kind: mode, id }
            : {
                kind: 'job',
                id,
                key: request.headers.get('Idempotency-Key') || randomUUID(),
                revision: body.revision,
                command:
                  mode === 'action'
                    ? body
                    : mode === 'configure'
                      ? { action: 'configure', backupHours: body.backupHours }
                      : { action: mode },
              }
    );
    const endpoints = listEndpoints().filter((e) => e.nodeId === nodeId);
    if (!cliActor && (op.kind === 'create' || op.kind === 'port'))
      requireDatabaseAccess(actor, 'operate');
    if (!cliActor && op.kind === 'job') {
      const { action } = op.command;
      switch (action) {
        case 'restore':
        case 'purge':
        case 'rotate':
          requireDatabaseAccess(actor, action);
          break;
        case 'transfer':
          requireDatabaseAccess(actor, 'publish');
          requireDatabaseAccess(actor, 'operate');
          break;
        case 'reader':
        case 'dropReader':
          requireDatabaseAccess(actor, 'rotate');
          break;
        default:
          requireDatabaseAccess(actor, 'operate');
      }
      if (
        [
          'transfer',
          'renew',
          'purge',
          'restore',
          'rotate',
          'reader',
          'dropReader',
          'retire',
        ].includes(op.command.action)
      )
        await databaseActor(request, true);
    }
    if (op.kind === 'job') {
      if (
        ['transfer', 'purge', 'retire', 'stop', 'deploy', 'restart', 'renew'].includes(
          op.command.action
        )
      )
        requireState(
          !endpoints.some((e) => e.id === id),
          'Disable the hub endpoint before this operation'
        );
    }
    if (nodeId !== 'hub')
      requireState(
        connectedNodes().includes(nodeId) && (await authorizeNode(nodeId)),
        'Fleet node is offline or unavailable',
        503
      );
    if (op.kind === 'port' && nodeId !== 'hub') {
      // Fleet forwarding rules live on the hub. Never fall back to a local probe.
      for (let attempt = 0; attempt < 3; attempt++) {
        const result = await dispatchFleet(nodeId, actor, op);
        requireState('available' in result, 'Invalid port response', 502);
        const conflict = await NodeModel.exists({
          _id: nodeId,
          'proxyRules.localPort': result.port,
        });
        if (!conflict || op.port !== undefined)
          return NextResponse.json(
            { ...result, available: result.available && !conflict },
            { headers: { 'Cache-Control': 'no-store' } }
          );
      }
      throw new DatabaseFault('Could not find a free port on this machine. Try again.', 503);
    }
    if (op.kind === 'job' && ['deploy', 'start', 'restart', 'renew'].includes(op.command.action))
      await checkForwarding(nodeId, op.id, actor);
    if (op.kind === 'create' && endpoint) {
      if (!cliActor) {
        requireDatabaseAccess(actor, 'publish');
        await databaseActor(request, true);
      }
      requireState(op.body.publicHost, 'An endpoint DNS name is required for public access.', 400);
      requireState(gatewayEnabled(), 'Configure the database gateway on the hub first.', 503);
      await preflightEndpoint(
        { ...endpoint, nodeId, host: op.body.publicHost, engine: op.body.templateId },
        nodeId === 'hub' ? op.body.port : undefined
      );
    }
    const reservedPort =
      op.kind === 'create'
        ? op.body.port
        : op.kind === 'job' && op.command.action === 'restore'
          ? op.command.port
          : undefined;
    if (nodeId !== 'hub' && reservedPort)
      requireState(
        !(await NodeModel.exists({ _id: nodeId, 'proxyRules.localPort': reservedPort })),
        'Existing Fleet rule targets this port. Remove the rule before deployment.'
      );
    const response =
      nodeId === 'hub'
        ? await execute({ actor, op }, 'local')
        : await dispatchFleet(nodeId, actor, op);
    if (op.kind === 'create' && endpoint && op.body.publicHost && 'database' in response) {
      const database = response.database;
      try {
        await scheduleSetup({
          nodeId,
          id: database.id,
          host: op.body.publicHost,
          localPort: op.body.port,
          engine: op.body.templateId,
          actor,
          cli: !!cliActor,
          endpoint,
        });
        return NextResponse.json(
          { database: { ...database, setup: { stage: 'deploy' } } },
          { status: 201 }
        );
      } catch {
        log.error('Unable to schedule database setup', { id: database.id, nodeId });
        return NextResponse.json(
          {
            database,
            warning:
              'The database was saved as a private draft. Automatic setup could not be queued. Deploy this draft to continue.',
          },
          { status: 201 }
        );
      }
    }
    if (mode === 'detail' && 'database' in response && !response.database.managedBy) {
      const database = response.database;
      return NextResponse.json({
        ...response,
        database: {
          ...database,
          setup: (await setupStatuses(nodeId, [database.id])).get(database.id),
        },
      });
    }
    if (mode === 'list') {
      const { databases, defaultDataRoot } = z
        .object({
          defaultDataRoot: z.string().optional(),
          databases: z.array(z.object({ id: objectId }).passthrough()),
        })
        .parse(response);
      const setups = await setupStatuses(
        nodeId,
        databases.filter((d) => !d.managedBy).map((db) => db.id)
      );
      const nodes = connectedNodes();
      const targets = nodes.length
        ? await NodeModel.find({
            ...enrollmentFilter,
            _id: { $in: nodes },
            status: { $in: ['online', 'degraded'] },
            lastSeen: { $gte: new Date(Date.now() - 180000) },
            pairingVerifiedAt: { $ne: null },
            'maintenance.enabled': { $ne: true },
          })
            .select('_id name')
            .lean()
        : [];
      const unavailable =
        nodeId === 'hub' && new URL(request.url).searchParams.get('inventory') === 'all'
          ? await NodeModel.find({
              ...enrollmentFilter,
              'databaseHosting.enabled': true,
              _id: { $nin: targets.map((n) => n._id) },
            })
              .select('name')
              .lean()
          : [];
      return NextResponse.json(
        {
          localMachine: machineName(),
          unavailable: unavailable.map((n) => n.name),
          defaultDataRoot,
          databases: databases.map((db) => ({
            ...db,
            setup: setups.get(db.id),
            endpoint: db.managedBy ? db.endpoint : endpoints.find((e) => e.id === db.id),
          })),
          targets: targets.map((n) => ({ id: String(n._id), name: n.name })),
          endpoints: listEndpoints(),
          gateway: gatewayEnabled(),
          canTransfer: nodeId === 'hub' && !!process.env.SERVERMON_DB_NODE_ID,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return NextResponse.json(response, {
      status: mode === 'create' ? 201 : mode === 'detail' || mode === 'port' ? 200 : 202,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    if (error instanceof DiscoveryError)
      return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof DatabaseFault)
      return NextResponse.json({ error: error.message }, { status: error.status });
    if (
      error instanceof z.ZodError &&
      error.issues.some((issue) => issue.path.includes('dataRoot'))
    )
      return NextResponse.json({ error: dataRootMessage }, { status: 400 });
    if (error instanceof SyntaxError || error instanceof z.ZodError)
      return NextResponse.json(
        { error: 'Invalid database request. Check names, password length, ports and policy.' },
        { status: 400 }
      );
    if ((error as { code?: number })?.code === 11000)
      return NextResponse.json({ error: 'Name or port already reserved' }, { status: 409 });
    log.error('Database request failed', { mode });
    return NextResponse.json(
      {
        error:
          'Database operation unavailable. Check target, backup, DNS and gateway configuration.',
      },
      { status: 503 }
    );
  }
}
