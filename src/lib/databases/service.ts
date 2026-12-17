import { fleetDatabaseView } from './hubInventory';
import { dataRootSchema } from '@/modules/databases/storage';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import connectDB from '@/lib/db';
import ManagedDatabase, { type IManagedDatabase } from '@/models/ManagedDatabase';
import type {
  CreateManagedDatabaseInput,
  DatabaseExplorerKind,
  DatabaseExplorerStatus,
  DatabaseRestartPolicy,
  DatabaseTemplateId,
  ManagedDatabaseDTO,
  ManagedDatabaseStatus,
} from '@/modules/databases/types';
import {
  buildDatabaseConnectionDetails,
  getDatabaseDataPath,
  getDatabaseTemplate,
} from './templates';
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/;
const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const MONGO_EXPRESS_IMAGE =
  process.env.SERVERMON_MONGO_EXPRESS_IMAGE || 'mongo-express:1.0.2-20-alpine3.19';
const PGWEB_IMAGE = process.env.SERVERMON_PGWEB_IMAGE || 'sosedoff/pgweb:0.16.2';
const PHPMYADMIN_IMAGE = process.env.SERVERMON_PHPMYADMIN_IMAGE || 'phpmyadmin:5.2.2-apache';
export const DATABASE_EXPLORER_IDLE_TIMEOUT_MINUTES = 30;

import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { isReservedDatabase, isReservedUsername } from './templates';
import { caPath } from './engine';
import {
  inspectDataRoot,
  requireState,
  seal,
  engineInput,
  inspect,
  docker,
  removeExplorer,
  nameFor,
  labels,
} from './runtime';
export const passwordSchema = z
  .string()
  .min(12)
  .max(255)
  .refine((p) => !Array.from(p).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127))
  .refine((p) => p.trim() === p);
export const hostname = z
  .hostname()
  .toLowerCase()
  .refine((v) => v.includes('.') && !v.endsWith('.') && !/^[0-9.]+$/.test(v));
export const CreateManagedDatabaseSchema = z
  .object({
    name: z
      .string()
      .trim()
      .regex(NAME_PATTERN, 'Use letters, numbers, spaces, dots, dashes, or underscores'),
    templateId: z.enum(['mongo', 'postgres', 'mysql']),
    version: z.string().trim().min(1).max(12),
    port: z.number().int().min(1).max(65535),
    username: z.string().trim().regex(IDENTIFIER_PATTERN, 'Invalid username'),

    password: passwordSchema,
    databaseName: z.string().regex(IDENTIFIER_PATTERN),
    publicRoute: z.literal(false).default(false),
    publicHost: hostname.optional(),
    dataRoot: dataRootSchema.optional(),
    sslMode: z.literal('require').default('require'),
    memoryMb: z.number().int().min(512).max(1048576).default(1024),
    cpus: z.number().min(0.25).max(256).default(1),
    backupHours: z.number().int().min(0).max(168).default(0),
    restartPolicy: z
      .enum(['unless-stopped', 'always', 'on-failure', 'no'])
      .default('unless-stopped'),

    extraEnv: z.object({}).strict().optional(),
  })
  .superRefine((value, ctx) => {
    const template = getDatabaseTemplate(value.templateId);
    if (!template.versions.includes(value.version)) {
      ctx.addIssue({
        code: 'custom',
        path: ['version'],
        message: `${template.name} ${value.version} is not supported yet`,
      });
    }

    if (
      isReservedUsername(value.username) ||
      isReservedDatabase(value.databaseName) ||
      (value.templateId === 'mysql' && value.username.length > 32)
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Choose a non-reserved application user and database name',
      });
  });
function sanitizeDatabaseSlug(value: string): string {
  if (value.includes('/') || value.includes('\\') || value.includes('..')) {
    throw new Error('Database slug must not contain path traversal');
  }
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) {
    throw new Error('Database slug must start and end with a letter or number');
  }
  return slug;
}
function getExplorerKind(templateId: DatabaseTemplateId): DatabaseExplorerKind {
  if (templateId === 'mongo') return 'mongo-express';
  if (templateId === 'postgres') return 'pgweb';
  return 'phpmyadmin';
}

function getExplorerImage(templateId: DatabaseTemplateId): string {
  if (templateId === 'mongo') return MONGO_EXPRESS_IMAGE;
  if (templateId === 'postgres') return PGWEB_IMAGE;
  return PHPMYADMIN_IMAGE;
}

function getExplorerInternalPort(templateId: DatabaseTemplateId): number {
  return templateId === 'mysql' ? 80 : 8081;
}

function getExplorerUpstreamBasePath(id: string, kind: DatabaseExplorerKind): string | undefined {
  return kind === 'mongo-express' || kind === 'pgweb' ? buildExplorerProxyPath(id) : undefined;
}

function encodeCredential(value: string): string {
  return encodeURIComponent(value);
}

export function buildExplorerProxyPath(id: string): string {
  return `/api/modules/databases/${encodeURIComponent(id)}/explore/proxy/`;
}

function toIsoDate(value: Date | string | undefined): string | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

interface ManagedDatabaseDTORecord {
  _id: { toString: () => string };
  name: string;
  slug: string;
  templateId: DatabaseTemplateId;
  version: string;
  image: string;
  host: string;
  port: number;
  internalPort: number;
  username: string;
  password?: string;
  databaseName: string;
  dataPath: string;
  publicRoute: boolean;
  bindAddress: '127.0.0.1' | '0.0.0.0';
  sslMode: 'disable' | 'prefer' | 'require';
  restartPolicy: DatabaseRestartPolicy;
  extraEnv?: Map<string, string> | Record<string, string>;
  status: ManagedDatabaseStatus;
  containerId?: string;
  containerName?: string;
  logs: string[];
  explorerStatus?: DatabaseExplorerStatus;
  explorerKind?: DatabaseExplorerKind;
  explorerImage?: string;
  explorerPort?: number;
  explorerContainerName?: string;
  explorerLogs?: string[];
  explorerStartedAt?: Date | string;
  explorerLastAccessedAt?: Date | string;
  explorerIdleTimeoutMinutes?: number;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  lastDeployedAt?: Date | string;
}

function toDate(value: Date | string | undefined): Date | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value : new Date(value);
}

function getExplorerIdleTimeoutMinutes(
  db: Pick<ManagedDatabaseDTORecord, 'explorerIdleTimeoutMinutes'>
): number {
  return db.explorerIdleTimeoutMinutes ?? DATABASE_EXPLORER_IDLE_TIMEOUT_MINUTES;
}

function getExplorerLastActivityDate(
  db: Pick<ManagedDatabaseDTORecord, 'explorerLastAccessedAt' | 'explorerStartedAt'>
): Date | undefined {
  return toDate(db.explorerLastAccessedAt) ?? toDate(db.explorerStartedAt);
}

export function getExplorerIdleExpiresAt(
  db: Pick<
    ManagedDatabaseDTORecord,
    'explorerLastAccessedAt' | 'explorerStartedAt' | 'explorerIdleTimeoutMinutes'
  >
): Date | undefined {
  const lastActivity = getExplorerLastActivityDate(db);
  if (!lastActivity) return undefined;
  return new Date(lastActivity.getTime() + getExplorerIdleTimeoutMinutes(db) * 60 * 1000);
}

export function isExplorerIdleExpired(
  db: Pick<
    ManagedDatabaseDTORecord,
    | 'explorerStatus'
    | 'explorerPort'
    | 'explorerLastAccessedAt'
    | 'explorerStartedAt'
    | 'explorerIdleTimeoutMinutes'
  >,
  now = new Date()
): boolean {
  if (db.explorerStatus !== 'running' || !db.explorerPort) return false;
  const idleExpiresAt = getExplorerIdleExpiresAt(db);
  return Boolean(idleExpiresAt && idleExpiresAt.getTime() <= now.getTime());
}

export function mapManagedDatabaseToDTO(
  db: ManagedDatabaseDTORecord &
    Partial<
      Pick<
        IManagedDatabase,
        | 'owner'
        | 'operation'
        | 'revision'
        | 'reader'
        | 'restoring'
        | 'backupHours'
        | 'lastBackupAt'
        | 'retiredAt'
        | 'observed'
        | 'audit'
        | 'cpus'
        | 'memoryMb'
      >
    >
): ManagedDatabaseDTO {
  const op = db.operation;
  const stale = !db.observed || Date.now() - Date.parse(db.observed.checkedAt) > 180000;
  return {
    revision: db.revision,
    legacy: !db.owner,
    reader: db.reader,
    restoring: db.restoring,
    memoryMb: db.memoryMb,
    cpus: db.cpus,
    backupHours: db.backupHours,
    lastBackupAt: toIsoDate(db.lastBackupAt),
    retiredAt: toIsoDate(db.retiredAt),
    certificateHost: db.host,
    observed: db.observed,
    operation: op && {
      id: op.id,
      action: op.action,
      state: op.state,
      stage: op.stage,
      actor: op.actor,
      updatedAt: op.updatedAt,
    },
    id: db._id.toString(),
    name: db.name,
    slug: db.slug,
    templateId: db.templateId,
    version: db.version,
    image: db.image,
    host: db.owner ? '127.0.0.1' : db.host,
    port: db.port,
    internalPort: db.internalPort,
    username: db.username,
    databaseName: db.databaseName,
    dataPath: db.dataPath,
    publicRoute: db.publicRoute,
    bindAddress: db.bindAddress,
    sslMode: db.sslMode,
    restartPolicy: db.restartPolicy,
    status: db.owner && db.status === 'running' && stale ? 'unknown' : db.status,
    containerId: db.containerId,
    containerName: db.containerName,
    connection: buildDatabaseConnectionDetails({
      templateId: db.templateId,
      host: db.owner ? '127.0.0.1' : db.host,
      port: db.port,
      username: db.username,
      password: '',
      databaseName: db.databaseName,
      sslMode: db.sslMode,
      includeSecret: false,
    }),
    explorer: {
      status: db.explorerStatus ?? 'stopped',
      kind: db.explorerKind ?? getExplorerKind(db.templateId),
      image: db.explorerImage,
      containerName: db.explorerContainerName,
      port: db.explorerPort,
      proxyPath:
        db.explorerStatus === 'running' || db.explorerStatus === 'starting'
          ? buildExplorerProxyPath(db._id.toString())
          : undefined,
      logs: [],
      startedAt: toIsoDate(db.explorerStartedAt),
      lastAccessedAt: toIsoDate(db.explorerLastAccessedAt),
      idleTimeoutMinutes: getExplorerIdleTimeoutMinutes(db),
      idleExpiresAt: toIsoDate(getExplorerIdleExpiresAt(db)),
    },
    securityNotes: !db.owner
      ? ['Legacy instance. Inspect bindings and migrate before managed operations.']
      : ['Loopback only on the database host. Use the hub gateway for remote access.'],
    logs: db.audit ?? [],
    createdAt: toIsoDate(db.createdAt),
    updatedAt: toIsoDate(db.updatedAt),
    lastDeployedAt: toIsoDate(db.lastDeployedAt),
  };
}
// Bind exactly where Docker publishes the database. Port zero asks the OS
// for a candidate. Close the probe before returning or attempting deployment.
async function findAvailableLocalPort(port = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
      const address = server.address() as AddressInfo | null;
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        if (!address?.port) {
          reject(new Error('Unable to allocate local port'));
          return;
        }
        resolve(address.port);
      });
    });
  });
}

export async function databasePort(requested?: number) {
  // Drafts and stopped deployments still own their ports, across both owners.
  for (let attempt = 0; attempt < 8; attempt++) {
    let port: number;
    try {
      port = await findAvailableLocalPort(requested);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (requested && (code === 'EADDRINUSE' || code === 'EACCES'))
        return { port: requested, available: false };
      throw error;
    }
    const reserved = await ManagedDatabase.exists({ port });
    if (!reserved || requested) return { port, available: !reserved };
  }
  throw new Error('Unable to find a free database port');
}

type ExplorerReadyFetcher = (url: string, init: RequestInit) => Promise<Response>;
type ExplorerReadySleeper = (ms: number) => Promise<void>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitForExplorerHttpReady(
  port: number,
  options: {
    attempts?: number;
    intervalMs?: number;
    path?: string;
    fetcher?: ExplorerReadyFetcher;
    sleeper?: ExplorerReadySleeper;
  } = {}
): Promise<void> {
  const attempts = options.attempts ?? 45;
  const intervalMs = options.intervalMs ?? 1000;
  const fetcher = options.fetcher ?? fetch;
  const sleeper = options.sleeper ?? sleep;
  const path = options.path?.startsWith('/') ? options.path : `/${options.path ?? ''}`;
  const url = new URL(path, `http://127.0.0.1:${port}`).toString();
  let lastError = 'no response';

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetcher(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(2000),
      });
      if (response.status < 400) return;
      lastError = `HTTP ${response.status}`;
    } catch (error: unknown) {
      lastError = error instanceof Error ? error.message : 'fetch failed';
    }

    if (attempt < attempts - 1) {
      await sleeper(intervalMs);
    }
  }

  throw new Error(`Explorer did not become ready on ${url}: ${lastError}`);
}
export async function listManagedDatabases(owner?: string) {
  await connectDB();
  const filter = owner === 'fleet' ? { owner } : {};
  return (
    await ManagedDatabase.find(filter).sort({ createdAt: -1 }).lean<IManagedDatabase[]>()
  ).map((db) => {
    const dto = mapManagedDatabaseToDTO(db);
    return owner === 'local' && db.owner === 'fleet' ? fleetDatabaseView(dto) : dto;
  });
}
export async function createManagedDatabase(
  input: CreateManagedDatabaseInput,
  owner = 'local',
  actor = 'admin',
  restoring = false,
  restoreRootPin?: string
) {
  const parsed = CreateManagedDatabaseSchema.parse(input);
  await connectDB();
  const _id = new Types.ObjectId();
  const id = _id.toString();
  const template = getDatabaseTemplate(parsed.templateId);
  const slug = sanitizeDatabaseSlug(parsed.name);
  requireState(
    (await databasePort(parsed.port)).available,
    'Host port is in use or reserved. Choose another port.'
  );
  const dataRootPin = parsed.dataRoot ? await inspectDataRoot(parsed.dataRoot) : undefined;
  if (restoring && parsed.dataRoot)
    requireState(dataRootPin === restoreRootPin, 'Restore storage changed after submission');
  const db = await ManagedDatabase.create({
    _id,
    owner,
    name: parsed.name,
    slug,
    templateId: template.id,
    version: parsed.version,
    image: template.image + ':' + parsed.version,
    host: parsed.publicHost || '127.0.0.1',
    port: parsed.port,
    reservedPort: parsed.port,
    internalPort: template.internalPort,
    username: parsed.username,
    databaseName: parsed.databaseName,
    credentials: seal(id, {
      password: parsed.password,
      adminPassword: randomBytes(30).toString('hex'),
    }),
    dataRoot: parsed.dataRoot,
    dataRootPin,
    dataPath: getDatabaseDataPath(id, parsed.dataRoot),
    publicRoute: false,
    bindAddress: '127.0.0.1',
    sslMode: 'require',
    restartPolicy: parsed.restartPolicy,
    explorerKind: getExplorerKind(template.id),
    revision: 1,
    backupHours: parsed.backupHours,
    cpus: parsed.cpus,
    memoryMb: parsed.memoryMb,
    restoring,
    audit: [new Date().toISOString() + ' ' + actor + ' created instance'],
  });
  return mapManagedDatabaseToDTO(db);
}
export const idleFilter = {
  'operation.state': { $nin: ['running', 'queued', 'interrupted'] },
  explorerStatus: { $ne: 'starting' },
};
async function explorerRecord(id: string, actor: string) {
  await connectDB();
  const db = await ManagedDatabase.findOne({ _id: id, owner: 'local' });
  requireState(
    db && (!db.explorerOwner || db.explorerOwner === actor),
    'Explorer unavailable',
    403
  );
  return db;
}
export async function startManagedDatabaseExplorer(id: string, actor: string) {
  const prior = await explorerRecord(id, actor);
  if (
    prior.explorerStatus === 'running' &&
    !isExplorerIdleExpired(prior) &&
    (await inspect(prior, 'explorer'))?.State.Running
  )
    return mapManagedDatabaseToDTO(prior).explorer;
  const db = await ManagedDatabase.findOneAndUpdate(
    {
      _id: id,
      owner: 'local',
      status: 'running',
      ...idleFilter,
      retiredAt: { $exists: false },
      restoring: { $ne: true },
      $or: [{ explorerOwner: actor }, { explorerOwner: { $exists: false } }],
    },
    { $set: { explorerStatus: 'starting', explorerOwner: actor, explorerStartedAt: new Date() } },
    { returnDocument: 'after' }
  );
  requireState(db, 'Database unavailable or busy');
  try {
    requireState((await inspect(db))?.State.Running, 'Start database first');
    await removeExplorer(db);
    const engine = engineInput(db);
    const kind = getExplorerKind(db.templateId);
    const host = engine.containerName;
    const port = db.internalPort;
    const path = buildExplorerProxyPath(id);
    const auth =
      encodeCredential(engine.username) +
      ':' +
      encodeCredential(engine.password) +
      '@' +
      host +
      ':' +
      port +
      '/' +
      encodeCredential(engine.databaseName);
    const ca = '/tmp/servermon-ca.crt';
    const env: Record<string, string> =
      kind === 'mongo-express'
        ? {
            ME_CONFIG_MONGODB_SSL: 'true',
            ME_CONFIG_MONGODB_CA_FILE: ca,
            ME_CONFIG_MONGODB_URL:
              'mongodb://' +
              auth +
              '?authSource=admin&tls=true&tlsCAFile=' +
              encodeURIComponent(ca),
            ME_CONFIG_BASICAUTH: 'false',
            ME_CONFIG_SITE_BASEURL: path,
            ME_CONFIG_MONGODB_ENABLE_ADMIN: 'false',
          }
        : kind === 'pgweb'
          ? { PGWEB_DATABASE_URL: 'postgres://' + auth + '?sslmode=verify-full&sslrootcert=' + ca }
          : {
              PMA_HOST: host,
              PMA_PORT: String(port),
              PMA_USER: engine.username,
              PMA_PASSWORD: engine.password,
              PMA_ABSOLUTE_URI: path,
              PMA_SSL: '1',
              PMA_SSL_CA: ca,
              PMA_SSL_VERIFY: '1',
            };
    const image = getExplorerImage(db.templateId);
    await docker(['pull', image], 180000);
    db.explorerPort = await findAvailableLocalPort();
    db.explorerStatus = 'starting';
    db.explorerOwner = actor;
    db.explorerContainerName = nameFor(id, 'explorer');
    await db.save();
    await docker(
      [
        'run',
        '-d',
        '--name',
        db.explorerContainerName,
        ...labels(id, 'explorer'),
        '--network',
        nameFor(id, 'network'),
        '-p',
        '127.0.0.1:' + db.explorerPort + ':' + getExplorerInternalPort(db.templateId),
        '-v',
        caPath(engine) + ':' + ca + ':ro',
        ...Object.keys(env).flatMap((k) => ['-e', k]),
        image,
        ...(kind === 'pgweb'
          ? [
              '--no-ssh',
              '--lock-session',
              '--bind=0.0.0.0',
              '--listen=8081',
              '--prefix=' + path.slice(1, -1),
            ]
          : []),
      ],
      60000,
      env
    );
    await waitForExplorerHttpReady(db.explorerPort, {
      path: getExplorerUpstreamBasePath(id, kind),
    });
    db.explorerStatus = 'running';
    db.explorerLastAccessedAt = new Date();
    await db.save();
    return mapManagedDatabaseToDTO(db).explorer;
  } catch {
    await removeExplorer(db).catch(() => {
      db.explorerStatus = 'failed';
    });
    await db.save();
    throw new Error('Explorer startup failed');
  }
}
export async function stopManagedDatabaseExplorer(id: string, actor: string) {
  const db = await explorerRecord(id, actor);
  requireState(db.explorerStatus !== 'starting', 'Explorer starting');
  await removeExplorer(db);
  await db.save();
  return mapManagedDatabaseToDTO(db).explorer;
}
export async function getManagedDatabaseExplorerTarget(id: string, actor: string) {
  const db = await explorerRecord(id, actor);
  requireState(
    db.explorerOwner === actor &&
      db.explorerStatus === 'running' &&
      db.explorerPort &&
      !isExplorerIdleExpired(db) &&
      (await inspect(db, 'explorer'))?.State.Running,
    'Explorer closed'
  );
  return {
    port: db.explorerPort,
    upstreamBasePath: getExplorerUpstreamBasePath(id, getExplorerKind(db.templateId)),
  };
}
export async function touchManagedDatabaseExplorerActivity(id: string) {
  await ManagedDatabase.updateOne(
    { _id: id, explorerStatus: 'running' },
    { $set: { explorerLastAccessedAt: new Date() } }
  );
}
export async function cleanupIdleManagedDatabaseExplorers() {
  await connectDB();
  const rows = await ManagedDatabase.find({ owner: 'local', explorerStatus: { $ne: 'stopped' } });
  let stopped = 0;
  for (const db of rows) {
    if (
      !isExplorerIdleExpired(db) &&
      db.explorerStatus !== 'failed' &&
      !(
        db.explorerStatus === 'starting' &&
        Date.now() - (db.explorerStartedAt?.getTime() ?? 0) > 600000
      )
    )
      continue;
    await removeExplorer(db);
    await db.save();
    stopped++;
  }
  return stopped;
}
