import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { NextResponse } from 'next/server';
import Node, { type INode } from '@/models/Node';
import type { HostingInstruction, HostReport } from '../fleet/hostingProtocol';
import { databaseActor, type DatabasePrincipal } from './auth';
import { requireDatabaseAccess } from './access';
import { DatabaseFault, requireState } from './runtime';
import { createLogger } from '../logger';
import {
  configureHostingBind,
  connectedNodes,
  hostingBind,
  hostingInterfaces,
  listEndpoints,
  managedHosting,
  revokeEndpoint,
} from './gateway';

const log = createLogger('databases:hosting');
type Host = Pick<
  INode,
  | 'databaseHosting'
  | 'status'
  | 'pairingVerifiedAt'
  | 'pairingIssuedAt'
  | 'maintenance'
  | 'lastSeen'
  | 'servermon'
  | 'hostingReport'
  | 'servermonBridge'
>;
const generationMatches = (node: Host) =>
  node.databaseHosting?.pairingIssuedAt?.getTime() === node.pairingIssuedAt?.getTime();
function online(node: Host) {
  return !!(
    node.pairingVerifiedAt &&
    !node.maintenance?.enabled &&
    ['online', 'degraded'].includes(node.status) &&
    node.lastSeen &&
    Date.now() - node.lastSeen.getTime() < 180000
  );
}

// Called only after Fleet verifies this node's pairing token. The first public
// key is pinned atomically. A replacement identity requires a new enrollment.
export async function hostingReply(
  id: string,
  node: Host,
  report: HostReport
): Promise<HostingInstruction | undefined> {
  const intent = node.databaseHosting;
  const host = managedHosting();
  if (!intent || !host) return;
  const { generation, enabled } = intent;
  if (!enabled) return { enabled: false, generation };
  if (!generationMatches(node) || !node.pairingVerifiedAt || node.status === 'disabled') {
    host.revoke(id);
    return;
  }
  if (node.maintenance?.enabled) return;
  if (report.generation !== generation || !report.publicKey) return { generation, enabled };
  const publicKey = report.publicKey;
  if (intent.publicKey && intent.publicKey !== publicKey) return;
  const filter = {
    _id: id,
    'databaseHosting.enabled': true,
    'databaseHosting.generation': generation,
    pairingIssuedAt: node.pairingIssuedAt ?? null,
  };
  if (!intent.publicKey) {
    const pinned = await Node.updateOne(
      { ...filter, 'databaseHosting.publicKey': { $exists: false } },
      { $set: { 'databaseHosting.publicKey': publicKey } }
    );
    if (!pinned.modifiedCount) return;
  }
  const grant = await host.grant(id, generation, publicKey);
  if (report.serial === grant.serial) return;
  if (!(await Node.exists({ ...filter, 'databaseHosting.publicKey': publicKey }))) {
    host.revoke(id);
    return;
  }
  return { generation, enabled, grant };
}

export function hostingStatus(id: string, node: Host) {
  const intent = node.databaseHosting;
  const report = node.hostingReport;
  const host = managedHosting();
  const manual =
    node.servermonBridge?.modules.databases.manualTunnel ||
    (connectedNodes().includes(id) && !host?.expiry(id));
  const connected = connectedNodes().includes(id) && online(node);
  const version = node.servermonBridge?.modules.databases.hostingVersion;
  const eligible =
    online(node) &&
    node.servermon?.healthStatus === 'healthy' &&
    node.servermon.installed &&
    version === 1;
  const available =
    !!host &&
    !!report &&
    eligible &&
    !manual &&
    !['https', 'unsupported', 'upgrade'].includes(report.phase);
  const mismatch =
    intent?.enabled &&
    (!generationMatches(node) ||
      (report?.generation === intent.generation &&
        intent.publicKey &&
        report?.publicKey &&
        intent.publicKey !== report.publicKey));
  const hostingError = node.servermonBridge?.modules.databases.hostingError;
  const phase = manual
    ? 'manual'
    : !report
      ? 'agent'
      : mismatch
        ? 'identity'
        : !intent?.enabled
          ? report.phase === 'https' || report.phase === 'unsupported'
            ? report.phase
            : !version
              ? 'upgrade'
              : 'disabled'
          : !online(node)
            ? 'offline'
            : connected
              ? (hostingError ?? 'ready')
              : report.generation !== intent.generation
                ? 'pending'
                : report.phase === 'configured'
                  ? 'connecting'
                  : report.phase;
  return {
    enabled: !!intent?.enabled,
    generation: intent?.generation ?? null,
    phase,
    available,
    connected,
    expires: host?.expiry(id),
    bind: hostingBind(),
    interfaces: hostingBind() ? [] : hostingInterfaces(),
    localBackup: report?.localBackup,
    endpointCount: listEndpoints().filter((e) => e.nodeId === id).length,
  };
}
const changes = z
  .object({
    action: z.enum(['enable', 'retry', 'disable', 'gateway']),
    generation: z.uuid().nullable(),
    bind: z.union([z.ipv4(), z.ipv6()]).optional(),
  })
  .strict();
export async function manageHosting(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
  principal?: DatabasePrincipal
) {
  const response = (body: unknown, status = 200) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
  try {
    const write = request.method === 'POST';
    const actor = await databaseActor(request, write, principal);
    const id = z
      .string()
      .regex(/^[0-9a-f]{24}$/)
      .parse((await params).id);
    const node = await Node.findById(id).lean();
    requireState(node, 'Node not found', 404);
    const initial = hostingStatus(id, node);
    if (!write) return response(initial);
    requireDatabaseAccess(actor, 'operate');
    requireDatabaseAccess(actor, 'publish');
    const cmd = changes.parse(await request.json());
    requireState(initial.generation === cmd.generation, 'Hosting changed. Refresh and try again.');
    const host = managedHosting();
    requireState(host, 'Database hosting worker unavailable on this hub', 503);
    if (cmd.action === 'gateway') {
      requireState(
        cmd.bind && initial.connected && initial.enabled,
        'Select a hub interface after enrollment'
      );
      try {
        configureHostingBind(cmd.bind);
      } catch {
        throw new DatabaseFault(
          'Could not configure this interface. Check the hub data directory and available addresses.'
        );
      }
      log.info('Database gateway interface configured', { actor, id, bind: cmd.bind });
      return response(hostingStatus(id, node));
    }
    const enabled = cmd.action !== 'disable';
    if (enabled) {
      requireState(
        initial.available,
        'Update the agent and ServerMon, then verify node health, pairing and HTTPS.'
      );
      requireState(
        cmd.action === 'retry' ? initial.enabled && !initial.connected : !initial.enabled,
        'Refresh hosting status before retrying'
      );
      requireState(!initial.endpointCount, 'Revoke existing database endpoints first');
      try {
        await host.ready();
      } catch {
        throw new DatabaseFault(
          'Cannot create the tunnel authority. Check OpenSSL on the hub.',
          503
        );
      }
    } else requireState(initial.enabled, 'Hosting already disabled');
    const databaseHosting = {
      enabled,
      generation: randomUUID(),
      actor,
      changedAt: new Date(),
      pairingIssuedAt: node.pairingIssuedAt,
      ...(cmd.action === 'retry' && node.databaseHosting?.publicKey
        ? { publicKey: node.databaseHosting.publicKey }
        : {}),
    };
    const updated = await Node.findOneAndUpdate(
      {
        _id: id,
        'databaseHosting.generation': initial.generation,
        pairingIssuedAt: node.pairingIssuedAt ?? null,
      },
      { $set: { databaseHosting } },
      { returnDocument: 'after' }
    ).lean();
    requireState(updated, 'Hosting status changed. Refresh and try again.');
    host.revoke(id);
    log.info('Changed database hosting', { id, actor, action: cmd.action });
    if (!enabled)
      await Promise.all(
        listEndpoints()
          .filter((e) => e.nodeId === id)
          .map((e) => revokeEndpoint(id, e.id))
      );
    return response(hostingStatus(id, updated), 202);
  } catch (e) {
    if (e instanceof DatabaseFault) return response({ error: e.message }, e.status);
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return response({ error: 'Invalid enrollment request' }, 400);
    return response(
      { error: 'Database hosting request failed. Refresh to check the current state.' },
      503
    );
  }
}

export function hostingApi(request: Request, context: { params: Promise<{ id: string }> }) {
  return manageHosting(request, context);
}
