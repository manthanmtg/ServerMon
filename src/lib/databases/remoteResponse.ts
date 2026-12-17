import { X509Certificate } from 'node:crypto';
import { z } from 'zod';
import type { ManagedDatabaseDTO } from '@/modules/databases/types';
import { DatabaseFault } from './runtime';
import {
  buildDatabaseConnectionDetails,
  getDatabaseTemplate,
  isReservedDatabase,
  isReservedUsername,
} from './templates';

const objectId = z.string().regex(/^[0-9a-f]{24}$/);
const identifier = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,62}$/);
const engine = z.enum(['mongo', 'postgres', 'mysql']);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.number().int().nonnegative();
const date = z.iso.datetime();
const loopback = z.literal('127.0.0.1');
const hostname = z.hostname().refine((name) => name.includes('.') && !/^[0-9.]+$/.test(name));
const action = z.enum([
  'deploy',
  'start',
  'stop',
  'restart',
  'renew',
  'transfer',
  'backup',
  'check',
  'dropReader',
  'retire',
  'configure',
  'rotate',
  'reader',
  'restore',
  'purge',
]);
const operation = z
  .object({
    id: z.uuid(),
    action,
    actor: z.union([objectId, z.literal('scheduler')]),
    state: z.enum(['queued', 'running', 'succeeded', 'failed', 'interrupted']),
    updatedAt: date,
    stage: z.string().max(512),
  })
  .transform((job) => ({
    ...job,
    stage:
      job.state === 'running' && /^[A-Za-z0-9 ._-]{1,150}$/.test(job.stage)
        ? job.stage
        : job.action + ' ' + job.state,
  }));

const observed = z.object({
  checkedAt: date,
  healthy: z.boolean(),
  expiresAt: date.optional(),
  connections: count.optional(),
  sizeBytes: count.optional(),
  slowQueries: count.optional(),
  replication: z.enum(['standalone', 'primary', 'replica', 'degraded']).optional(),
  lagSeconds: z.number().nonnegative().optional(),
  failover: z.literal(false).optional(),
  pointInTimeRecovery: z.literal(false).optional(),
  latencyMs: count.optional(),
  cpu: z
    .string()
    .regex(/^(?:[0-9.]+%)?$/)
    .max(32)
    .optional(),
  memory: z
    .string()
    .regex(/^[0-9.KMGTPBki /]*$/i)
    .max(80)
    .optional(),
  diskFreeBytes: count.optional(),
  restarts: count.optional(),
  binding: z
    .string()
    .regex(/^127\.0\.0\.1:\d{1,5}$/)
    .optional(),
  error: z.enum(['Stopped', 'Container missing', 'Database check failed']).optional(),
});

function auditOnly(line: string) {
  const [at, actor, ...rest] = line.split(' ');
  if (!date.safeParse(at).success || (actor !== 'scheduler' && !objectId.safeParse(actor).success))
    return false;
  return (
    rest.length === 2 &&
    ((rest[0] === 'created' && rest[1] === 'instance') ||
      (rest[0] === 'queued' && action.safeParse(rest[1]).success) ||
      (action.safeParse(rest[0]).success && rest[1] === 'completed'))
  );
}

// Never pass a node-supplied connection string, shell command, endpoint, Explorer URL,
// raw log or credential through to the browser. Project only the approved DTO fields.
const database = z
  .object({
    id: objectId,
    revision: z.number().int().positive(),
    legacy: z.literal(false),
    name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/),
    slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
    templateId: engine,
    version: z.string().max(12),
    certificateHost: z.union([loopback, hostname]),
    host: loopback,
    port: z.number().int().min(1).max(65535),
    username: identifier.refine((v) => !isReservedUsername(v)),
    databaseName: identifier.refine((v) => !isReservedDatabase(v)),
    dataPath: z
      .string()
      .max(4096)
      .regex(/^\/[a-zA-Z0-9_./ -]+$/),
    publicRoute: z.literal(false),
    bindAddress: loopback,
    sslMode: z.literal('require'),
    restartPolicy: z.enum(['unless-stopped', 'always', 'on-failure', 'no']),
    status: z.enum(['draft', 'deploying', 'running', 'stopped', 'failed', 'unknown']),
    containerId: digest.optional(),
    reader: z.boolean().optional(),
    restoring: z.boolean().optional(),
    backupHours: count.max(168).optional(),
    memoryMb: count.min(512).max(1048576).optional(),
    cpus: z.number().min(0.25).max(256).optional(),
    observed: observed.optional(),
    operation: operation.optional(),
    createdAt: date.optional(),
    updatedAt: date.optional(),
    lastBackupAt: date.optional(),
    retiredAt: date.optional(),
    lastDeployedAt: date.optional(),
    logs: z.array(z.string().max(1024)).max(100).default([]),
  })
  .refine(
    (db) =>
      getDatabaseTemplate(db.templateId).versions.includes(db.version) &&
      db.dataPath.endsWith('/' + db.id + '/data') &&
      !db.dataPath.split('/').includes('..') &&
      (!db.observed?.binding || db.observed.binding === '127.0.0.1:' + db.port)
  )
  .transform((db): ManagedDatabaseDTO => {
    const template = getDatabaseTemplate(db.templateId);
    return {
      ...db,
      image: template.image + ':' + db.version,
      internalPort: template.internalPort,
      containerName: db.containerId ? 'sm-db-' + db.id : undefined,
      connection: buildDatabaseConnectionDetails({ ...db, password: '', includeSecret: false }),
      explorer: {
        status: 'stopped',
        kind:
          db.templateId === 'mongo'
            ? 'mongo-express'
            : db.templateId === 'mysql'
              ? 'phpmyadmin'
              : 'pgweb',
        logs: [],
        idleTimeoutMinutes: 30,
      },
      securityNotes: ['Loopback only on the database host. Use the hub gateway for remote access.'],
      logs: db.logs.filter(auditOnly),
    };
  });

const backup = z.object({
  id: z.uuid(),
  createdAt: date,
  completedAt: date,
  templateId: engine,
  version: z.string().max(12),
  databaseName: identifier,
  tool: z
    .string()
    .max(80)
    .regex(/^(pg_dump|mysqldump|mongodump) [0-9.]+$/),
  consistency: z.enum([
    'PostgreSQL transaction snapshot',
    'MySQL single-database table locks',
    'MongoDB write suspension (fsyncLock)',
  ]),
  keyId: z.string().regex(/^[0-9a-f]{16}$/),
  bytes: count.positive(),
  sha256: digest,
  retention: count.min(1).max(365),
  restoredAt: date.optional(),
  restoreMs: count.optional(),
});

const ca = z
  .string()
  .max(16384)
  .transform((pem) => {
    const cert = new X509Certificate(pem);
    if (!cert.ca || !cert.verify(cert.publicKey) || cert.toString().trim() !== pem.trim())
      throw new Error();
    return cert.toString();
  });

const defaultDataRoot = z
  .string()
  .max(4096)
  .regex(/^\/[a-zA-Z0-9_./ -]+$/)
  .optional()
  .catch(undefined);

type RemoteOperation = {
  kind: 'list' | 'detail' | 'create' | 'job' | 'port';
  port?: number;
  id?: string;
  key?: string;
};
export function parseRemote(op: RemoteOperation, raw: unknown) {
  try {
    switch (op.kind) {
      case 'port':
        return z
          .object({
            port: z.number().int().min(1).max(65535),
            available: z.boolean(),
            defaultDataRoot,
          })
          .refine((result) =>
            op.port === undefined
              ? result.port >= 1024 && result.available
              : result.port === op.port
          )
          .parse(raw);
      case 'list':
        return z
          .object({
            defaultDataRoot,
            databases: z
              .array(database)
              .max(4096)
              .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length),
          })
          .parse(raw);
      case 'create':
        return z.object({ database }).parse(raw);
      case 'job':
        return z.object({ operationId: z.uuid().refine((id) => id === op.key) }).parse(raw);
      case 'detail':
        return z
          .object({ database, backups: z.array(backup).max(1024).nullable(), ca: ca.nullable() })
          .refine(
            (row) =>
              row.database.id === op.id &&
              !row.backups?.some(
                (b) =>
                  b.templateId !== row.database.templateId ||
                  b.version !== row.database.version ||
                  b.databaseName !== row.database.databaseName
              )
          )
          .parse(raw);
    }
  } catch {
    throw new DatabaseFault('Invalid response from database node', 502);
  }
}
