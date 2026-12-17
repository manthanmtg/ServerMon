import { requireDatabaseAccess } from './access';
import { parseRemote } from './remoteResponse';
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
  CreateManagedDatabaseSchema,
  hostname,
  listManagedDatabases,
  mapManagedDatabaseToDTO,
} from './service';
import {
  connectedNodes,
  gatewayEnabled,
  listEndpoints,
  publishEndpoint,
  remoteDatabase,
  revokeEndpoint,
  startGateway,
} from './gateway';
import { engineInput, DatabaseFault, inspect, requireState } from './runtime';
import { readCa } from './engine';
import { listBackups } from './backup';
import { databaseActor } from './auth';

const log = createLogger('api:databases');
const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const target = z.union([objectId, z.literal('hub')]);
const operation = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list') }),
  z.object({ kind: z.literal('create'), body: CreateManagedDatabaseSchema }),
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
export async function authorizeNode(nodeId: string) {
  await connectDB();
  return !!(await NodeModel.exists({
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
  if (op.kind === 'list') return { databases: await listManagedDatabases(owner) };
  if (op.kind === 'create') return { database: await createManagedDatabase(op.body, owner, actor) };
  const db = await ManagedDatabase.findOne({ _id: op.id, owner });
  requireState(db, 'No managed database on this target', 404);
  if (op.kind === 'job') return enqueue(db, op.command, actor, op.key, op.revision);
  const backups = await listBackups(op.id).catch(() => null);
  return {
    database: mapManagedDatabaseToDTO(db),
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
  return { port: db.port, host: db.host };
}
export function executeFleetOperation(input: unknown) {
  return execute(input, 'fleet');
}
export function startDatabases() {
  startGateway(executeFleetOperation, resolveTarget, authorizeNode);
  startJobs();
}
const networkAction = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('publish'),
    host: hostname,
    port: z.number().int().min(1024).max(65535),
    cidrs: z
      .array(z.union([z.cidrv4(), z.cidrv6()]))
      .min(1)
      .max(64),
  }),
  z.object({ action: z.literal('revoke') }),
]);
type Mode = 'list' | 'detail' | 'create' | 'action' | 'deploy' | 'retire' | 'configure';
async function checkForwarding(nodeId: string, id: string, actor: string) {
  if (nodeId === 'hub') return;
  const op = { kind: 'detail', id } as const;
  const detail = parseRemote(op, await remoteDatabase(nodeId, { actor, op }));
  requireState('database' in detail, 'Missing target');
  requireState(
    !(await NodeModel.exists({ _id: nodeId, 'proxyRules.localPort': detail.database.port })),
    'Remove conflicting Fleet proxy rules before deployment or publication'
  );
}
export async function manage(request: Request, mode: Mode, instance?: string) {
  try {
    const actor = await databaseActor(request);
    const nodeId = target.parse(new URL(request.url).searchParams.get('nodeId') ?? 'hub');
    const id = instance === undefined ? undefined : objectId.parse(instance);
    const body = ['create', 'action', 'configure'].includes(mode)
      ? z.record(z.string(), z.unknown()).parse(await request.json())
      : {};
    const network = mode === 'action' ? networkAction.safeParse(body) : null;
    if (network?.success && id) {
      requireDatabaseAccess(actor, 'publish');
      if (network.data.action === 'revoke') {
        await revokeEndpoint(nodeId, id);
        log.info('Database endpoint revoked', { id, nodeId, actor });
        return NextResponse.json({ revoked: true });
      }
      await databaseActor(request, true);
      requireState(gatewayEnabled(), 'Configure gateway bind address on hub', 503);
      if (nodeId !== 'hub')
        requireState(await authorizeNode(nodeId), 'Fleet target unavailable', 503);
      await checkForwarding(nodeId, id, actor);
      const endpoint = await publishEndpoint({ nodeId, id, ...network.data });
      log.info('Database endpoint published', { id, nodeId, actor });
      return NextResponse.json({ endpoint });
    }
    const op = operation.parse(
      mode === 'create'
        ? { kind: mode, body }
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
    if (op.kind === 'create') requireDatabaseAccess(actor, 'operate');
    if (op.kind === 'job') {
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
    if (op.kind === 'job' && ['deploy', 'start', 'restart', 'renew'].includes(op.command.action))
      await checkForwarding(nodeId, op.id, actor);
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
        : parseRemote(op, await remoteDatabase(nodeId, { actor, op }));
    if (mode === 'list') {
      const { databases } = z
        .object({ databases: z.array(z.object({ id: objectId }).passthrough()) })
        .parse(response);
      const nodes = connectedNodes();
      const targets = nodes.length
        ? await NodeModel.find({
            _id: { $in: nodes },
            status: { $in: ['online', 'degraded'] },
            lastSeen: { $gte: new Date(Date.now() - 180000) },
            pairingVerifiedAt: { $ne: null },
            'maintenance.enabled': { $ne: true },
          })
            .select('_id name')
            .lean()
        : [];
      return NextResponse.json(
        {
          databases: databases.map((db) => ({
            ...db,
            endpoint: endpoints.find((e) => e.id === db.id),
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
      status: mode === 'create' ? 201 : mode === 'detail' ? 200 : 202,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    if (error instanceof DatabaseFault)
      return NextResponse.json({ error: error.message }, { status: error.status });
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
