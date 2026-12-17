import { endpointConnections } from '@/modules/databases/connections';
import { createHash } from 'node:crypto';
import connectDB from '@/lib/db';
import { z } from 'zod';
import Node from '@/models/Node';
import { createLogger } from '@/lib/logger';
import { manage } from '../databases/management';
import { manageHosting } from '../databases/hosting';
import { getDatabaseTemplate, buildDatabaseConnectionDetails } from '../databases/templates';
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
  return new CliError(code, message);
}

function page(rows: unknown[], input: Record<string, unknown>) {
  const start = Number(input.cursor ?? 0);
  const end = start + Number(input.limit);
  return { data: rows.slice(start, end), nextCursor: end < rows.length ? String(end) : null };
}

// The CLI route verifies the token, action scope and strict input schema before dispatch.
export async function handleDatabaseCli(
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
  await connectDB();
  // Fleet's wire format requires a stable 24-hex audit ID for retries. Use the
  // server-side token name, never the secret or an identity from the command body.
  const actor = createHash('sha256')
    .update(tokenName ? 'cli:managed:' + tokenName : 'cli:environment')
    .digest('hex')
    .slice(0, 24);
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
    log.info('Database command requested', { actor, tokenName, nodeId, action, id });
  if (fleet) {
    const ctx = { params: Promise.resolve({ id: nodeId }) };
    const status = await unwrap(await manageHosting(request(), ctx, actor));
    const descriptor = hostingActions.find((entry) => entry.name === action);
    if (!descriptor || !('hosting' in descriptor)) return { data: status };
    return {
      data: await unwrap(
        await manageHosting(
          request({ action: descriptor.hosting, generation: status.generation, bind: fields.bind }),
          ctx,
          actor
        )
      ),
    };
  }
  const dispatch = async (
    mode: 'create' | 'action' | 'detail' | 'list',
    instance?: string,
    body?: unknown
  ) => unwrap(await manage(request(body), mode, instance, actor));
  if (action === 'create') {
    const template = getDatabaseTemplate(z.enum(['postgres', 'mysql', 'mongo']).parse(engine));
    const { publish, hubPort, tlsMode, manageFirewall, srv, ...creation } = fields;
    const result = await dispatch('create', undefined, {
      templateId: template.id,
      version: template.defaultVersion,
      port: template.defaultPort,
      username: template.defaultUsername,
      databaseName: template.defaultDatabaseName,
      publicHost: hostname,
      ...creation,
      ...(publish
        ? {
            endpoint: {
              port: hubPort,
              tlsMode,
              manageFirewall,
              srv,
              ...(Array.isArray(allow) && allow[0] === 'all'
                ? { allowAll: true, cidrs: [] }
                : { cidrs: allow }),
            },
          }
        : {}),
    });
    return {
      data: { ...result.database, nodeId, ...(result.warning ? { warning: result.warning } : {}) },
      status: 201,
    };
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

    const endpoint = database.managedBy
      ? database.endpoint
      : listEndpoints().find((e) => e.nodeId === nodeId && e.id === instance);
    const publicConnection =
      endpoint &&
      buildDatabaseConnectionDetails({
        ...database,
        host: endpoint.host,
        tlsMode: endpoint.tlsMode,
        port: endpoint.port,
        includeSecret: false,
        password: '',
      });
    return {
      data: {
        ...database,
        nodeId,
        backups,
        ca,
        endpoint,
        publicConnection,
        connections: endpoint && endpointConnections(database, endpoint),
      },
    };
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
    ...(Array.isArray(allow) && allow.length === 1 && allow[0] === 'all'
      ? { allowAll: true, cidrs: [] }
      : { cidrs: allow }),
    confirm: confirmName,
  });
  log.info('Database command accepted', {
    actor,
    tokenName,
    nodeId,
    action,
    id: instance,
    operationId: result.operationId,
  });
  return { data: { id: instance, nodeId, ...result }, status: result.operationId ? 202 : 200 };
}
