import { z } from 'zod';
import Node from '@/models/Node';
import { createLogger } from '@/lib/logger';
import { manage } from '../databases/management';
import { manageHosting } from '../databases/hosting';
import { getDatabaseTemplate, buildDatabaseConnectionDetails } from '../databases/templates';
import { databaseActor, type DatabasePrincipal } from '../databases/auth';
import { DatabaseFault } from '../databases/runtime';
import { listEndpoints } from '../databases/gateway';
import type { ManagedDatabaseDTO } from '@/modules/databases/types';
import { CliError } from './contract';
import { hostingActions } from './database-contract';

const log = createLogger('api:cli:databases');
const objectId = /^[a-f0-9]{24}$/;

async function resolveNode(value: string) {
  if (objectId.test(value)) return value;
  const node = await Node.findOne({ slug: value }).select('_id').lean();
  if (!node) throw new CliError('RECORD_NOT_FOUND', 'Unknown Fleet node.');
  return String(node._id);
}

async function unwrap(response: Response) {
  const data = await response.json();
  if (response.ok) return data;
  const message = typeof data.error === 'string' ? data.error : 'Database request failed.';
  throw databaseError(response.status, message);
}

function databaseError(status: number, message: string) {
  const code =
    status === 400
      ? 'INVALID_INPUT'
      : status === 404
        ? 'RECORD_NOT_FOUND'
        : status === 409
          ? 'CONFLICT'
          : status === 401 || status === 403
            ? 'INSUFFICIENT_SCOPE'
            : 'TRANSPORT_ERROR';
  return new CliError(
    code,
    message.includes('Sign in again')
      ? 'Sign in again, then choose Approve database operations on your CLI token in Settings.'
      : message
  );
}

function page(rows: unknown[], input: Record<string, unknown>) {
  const start = Number(input.cursor ?? 0);
  const end = start + Number(input.limit);
  return { data: rows.slice(start, end), nextCursor: end < rows.length ? String(end) : null };
}

// Only called with a verified token principal and the strict action schema's output.
// All mutations go through the same authorization, policy, and dispatch as the dashboard.
export async function handleDatabaseCli(
  principal: DatabasePrincipal,
  tokenName: string | undefined,
  resource: string,
  action: string,
  input: Record<string, unknown>
) {
  const {
    id,
    node,
    slug,
    confirm,
    idempotencyKey,
    hostname,
    confirmName,
    allow,
    engine,
    ...fields
  } = input;
  const fleet = resource === 'fleet.nodes';
  // Resolving a Fleet slug and reading hub routes precede the dashboard handlers.
  // Check the same live admin and view policy before either lookup.
  if (
    resource === 'databases.endpoints' ||
    fleet ||
    (node && node !== 'hub' && !objectId.test(String(node)))
  ) {
    try {
      await databaseActor(new Request('http://localhost/api/modules/databases'), false, principal);
    } catch (error) {
      if (error instanceof DatabaseFault) throw databaseError(error.status, error.message);
      throw error;
    }
  }
  const nodeId = fleet
    ? await resolveNode(String(slug))
    : node && node !== 'hub'
      ? await resolveNode(String(node))
      : 'hub';
  const request = (body?: unknown) =>
    new Request('http://localhost/api/modules/databases?nodeId=' + nodeId, {
      method: body ? 'POST' : 'GET',
      headers: idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey) } : {},
      body: JSON.stringify(body),
    });
  if (confirm || action === 'create')
    log.info('Database command requested', { actor: principal.id, tokenName, nodeId, action, id });
  if (fleet) {
    const ctx = { params: Promise.resolve({ id: nodeId }) };
    const status = await unwrap(await manageHosting(request(), ctx, principal));
    const descriptor = hostingActions.find((entry) => entry.name === action);
    if (!descriptor || !('hosting' in descriptor)) return { data: status };
    return {
      data: await unwrap(
        await manageHosting(
          request({ action: descriptor.hosting, generation: status.generation, bind: fields.bind }),
          ctx,
          principal
        )
      ),
    };
  }
  const dispatch = async (
    mode: 'create' | 'action' | 'detail' | 'list',
    instance?: string,
    body?: unknown
  ) => unwrap(await manage(request(body), mode, instance, principal));
  if (action === 'create') {
    const template = getDatabaseTemplate(z.enum(['postgres', 'mysql', 'mongo']).parse(engine));
    const result = await dispatch('create', undefined, {
      templateId: template.id,
      version: template.defaultVersion,
      port: template.defaultPort,
      username: template.defaultUsername,
      databaseName: template.defaultDatabaseName,
      publicHost: hostname,
      ...fields,
    });
    return { data: { ...result.database, nodeId }, status: 201 };
  }
  if (resource === 'databases.endpoints') {
    // Read hub state even if a worker has gone offline.
    return page(
      listEndpoints().filter((e) => !node || e.nodeId === nodeId),
      input
    );
  }
  const list = async (): Promise<ManagedDatabaseDTO[]> => (await dispatch('list')).databases;
  if (resource === 'databases' && action === 'list')
    return page(
      (await list()).map((db) => ({ ...db, nodeId })),
      input
    );
  let instance = String(id);
  if (!objectId.test(instance)) {
    const matches = (await list()).filter((db) => db.slug === id || db.name === id);
    if (!matches.length)
      throw new CliError('RECORD_NOT_FOUND', 'Database not found on this target. Check --node.');
    if (matches.length !== 1)
      throw new CliError('CONFLICT', 'Ambiguous database name. Use the immutable ID.');
    instance = matches[0].id;
  }
  if (action === 'get' || resource === 'databases.backups') {
    const { database, ca, backups } = await dispatch('detail', instance);
    if (resource === 'databases.backups') {
      if (!backups) throw new CliError('TRANSPORT_ERROR', 'Backup inventory unavailable.');
      return page(backups, input);
    }

    const endpoint = listEndpoints().find((e) => e.nodeId === nodeId && e.id === instance);
    const publicConnection =
      endpoint &&
      buildDatabaseConnectionDetails({
        ...database,
        host: endpoint.host,
        port: endpoint.port,
        includeSecret: false,
        password: '',
      });
    return { data: { ...database, nodeId, backups, ca, endpoint, publicConnection } };
  }
  const aliases: Record<string, string> = {
    'rotate-password': 'rotate',
    'set-reader': 'reader',
    'drop-reader': 'dropReader',
    'renew-certificate': 'renew',
    health: 'check',
  };
  const result = await dispatch('action', instance, {
    ...fields,
    action: aliases[action] ?? action,
    ...(typeof hostname === 'string' &&
      (action === 'restore' ? { publicHost: hostname } : { host: hostname })),
    cidrs: allow,
    confirm: confirmName,
  });
  log.info('Database command accepted', {
    actor: principal.id,
    tokenName,
    nodeId,
    action,
    id: instance,
    operationId: result.operationId,
  });
  return { data: { id: instance, nodeId, ...result }, status: result.operationId ? 202 : 200 };
}
