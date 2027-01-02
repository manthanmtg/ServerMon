import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes, createHmac, createCipheriv, createDecipheriv } from 'node:crypto';
import { constants } from 'node:fs';
import { dataRootSchema } from '@/modules/databases/storage';
import {
  access,
  readFile,
  writeFile,
  realpath,
  mkdir,
  statfs,
  readdir,
  lstat,
} from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { IManagedDatabase } from '@/models/ManagedDatabase';
import type { EngineInput } from './engine';
import { getDatabaseDataPath, getDatabaseTemplate, getDatabasesRoot } from './templates';

export class DatabaseFault extends Error {
  constructor(
    message: string,
    readonly status = 409
  ) {
    super(message);
  }
}
export function requireState(test: unknown, message: string, status = 409): asserts test {
  if (!test) throw new DatabaseFault(message, status);
}
function key() {
  const hex = process.env.SERVERMON_DATABASE_KEY;
  requireState(
    hex && /^[a-f0-9]{64}$/i.test(hex),
    'Configure a 32-byte hex SERVERMON_DATABASE_KEY on the target host',
    503
  );
  return Buffer.from(hex, 'hex');
}
export function requestHash(value: unknown) {
  return createHmac('sha256', key())
    .update('operation:v1:' + JSON.stringify(value))
    .digest('hex');
}
export function seal(context: string, data: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from('databases/v1/' + context));
  return Buffer.concat([
    iv,
    cipher.update(JSON.stringify(data)),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64');
}
export function openSealed(context: string, value: string): unknown {
  const bytes = Buffer.from(value, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from('databases/v1/' + context));
  cipher.setAuthTag(bytes.subarray(-16));
  return JSON.parse(
    Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString()
  );
}
export const nameFor = (id: string, kind: 'db' | 'explorer' | 'network' = 'db') =>
  'sm-' + kind + '-' + id;
export const instanceId = (db: Pick<IManagedDatabase, '_id'>) => db._id.toString();
export function engineInput(db: IManagedDatabase, fresh = false): EngineInput {
  const id = instanceId(db);
  requireState(db.credentials && db.owner, 'Legacy instance requires manual migration');
  const credentials = z
    .object({ password: z.string(), adminPassword: z.string() })
    .parse(openSealed(id, db.credentials));
  return {
    ...credentials,
    port: db.port,
    templateId: db.templateId,
    username: db.username,
    databaseName: db.databaseName,
    dataPath: db.dataPath,
    containerName: nameFor(id),
    containerId: db.containerId,
    host: db.host,
    sslMode: db.sslMode,
    version: db.version,
    image: db.image,
    fresh,
  };
}
export class StorageFault extends DatabaseFault {
  constructor() {
    super(
      'Choose an existing, writable data directory on the database host. Use a real path outside backup storage and other instances.',
      400
    );
  }
}

// Never create a custom mount point. A missing disk must not redirect writes to the OS disk.
export async function inspectDataRoot(root: string) {
  try {
    if (dataRootSchema.parse(root) !== root || (await realpath(root)) !== root)
      throw new StorageFault();
    const backup = process.env.SERVERMON_DATABASE_BACKUP_ROOT;
    if (backup) {
      const destination = await realpath(backup).catch(() => path.resolve(backup));
      if (
        destination === root ||
        root.startsWith(destination + '/') ||
        destination.startsWith(root + '/')
      )
        throw new StorageFault();
    }
    const stat = await lstat(root, { bigint: true });
    if (!stat.isDirectory()) throw new StorageFault();
    // An untrusted writer must not be able to replace an ancestor between checks.
    for (let dir = root; dir !== '/'; dir = path.dirname(dir)) {
      const info = await lstat(dir);
      if (!info.isDirectory() || (info.mode & 0o002 && !(info.mode & 0o1000)))
        throw new StorageFault();
      if (
        process.platform === 'linux' &&
        ((info.uid !== 0 && info.uid !== process.getuid?.()) ||
          (info.mode & 0o020 && !(info.mode & 0o1000)))
      )
        throw new StorageFault();
    }
    await access(root, constants.R_OK | constants.W_OK | constants.X_OK);
    return requestHash(['data-root', root, String(stat.dev), String(stat.ino)]);
  } catch {
    throw new StorageFault();
  }
}

type DatabasePathTarget = Pick<IManagedDatabase, '_id' | 'dataPath' | 'dataRoot' | 'dataRootPin'>;

async function checkCustomDirectory(
  db: Pick<IManagedDatabase, '_id' | 'dataRootPin'>,
  root: string,
  folder: string,
  create: boolean
) {
  const pin = await inspectDataRoot(root);
  const marker = path.join(folder, '.servermon-instance');
  const signature = requestHash(['data-directory', root, instanceId(db)]);
  const exists = await lstat(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!exists) {
    requireState(
      create && pin === db.dataRootPin,
      'Database storage is missing or the selected disk changed'
    );
    await mkdir(folder, { mode: 0o700 });
    await writeFile(marker, signature, { flag: 'wx', mode: 0o600 });
  } else {
    requireState(
      exists.isDirectory() &&
        (await realpath(folder)) === folder &&
        (exists.mode & 0o077) === 0 &&
        exists.uid === process.getuid?.(),
      'Unsafe database instance directory'
    );
    const file = await lstat(marker).catch(() => null);
    requireState(
      file?.isFile() &&
        file.size === signature.length &&
        (await readFile(marker, 'utf8')) === signature,
      'Cannot verify database storage ownership'
    );
  }
}

export async function checkPath(db: DatabasePathTarget, create = false) {
  const root = db.dataRoot ?? path.resolve(getDatabasesRoot());
  const folder = path.dirname(db.dataPath);
  requireState(
    db.dataPath === getDatabaseDataPath(instanceId(db), root) &&
      !root.includes(':') &&
      root !== '/',
    'Unexpected database directory'
  );
  if (db.dataRoot) await checkCustomDirectory(db, root, folder, create);
  for (const dir of db.dataRoot ? [db.dataPath] : [root, folder, db.dataPath]) {
    if (create)
      await mkdir(dir, { recursive: dir === root, mode: 0o700 }).catch(
        (e: NodeJS.ErrnoException) => {
          if (e.code !== 'EEXIST') throw e;
        }
      );
    requireState(
      (await lstat(dir)).isDirectory() && (await realpath(dir)) === dir,
      'Unsafe managed path'
    );
  }
  for (const entry of await readdir(folder, { withFileTypes: true }))
    requireState(!entry.isSymbolicLink(), 'Unsafe instance path');
  const fs = await statfs(folder);
  return fs.bavail * fs.bsize;
}
const run = promisify(execFile);
export async function docker(args: string[], timeout = 60000, env?: Record<string, string>) {
  try {
    const { stdout } = await run('docker', args, {
      timeout,
      maxBuffer: 2 ** 22,
      env: env ? { ...process.env, ...env } : undefined,
    });
    return stdout.trim();
  } catch (e) {
    const stderr = (e as { stderr?: string }).stderr || '';
    if (args[0] === 'container' && /No such (object|container)/i.test(stderr)) return '';
    if (args[0] === 'network' && args[1] === 'inspect' && /not found|No such network/i.test(stderr))
      return '';
    throw new DatabaseFault(
      'Docker ' + args[0] + ' failed. Check daemon, image, resources and port availability.',
      503
    );
  }
}
const inspectSchema = z.object({
  Id: z.string().regex(/^[a-f0-9]{64}$/),
  Config: z.object({ Labels: z.record(z.string(), z.string()).nullable() }),
  State: z.object({ Running: z.boolean() }),
  Mounts: z.array(z.object({ Source: z.string(), Destination: z.string() })),
  RestartCount: z.number(),
  HostConfig: z.object({
    PortBindings: z
      .record(z.string(), z.array(z.object({ HostIp: z.string(), HostPort: z.string() })))
      .nullable(),
  }),
});
export function verifyContainer(raw: string, db: IManagedDatabase, kind: 'db' | 'explorer' = 'db') {
  const info = inspectSchema.parse(JSON.parse(raw)[0]);
  const id = instanceId(db);
  const labels = info.Config.Labels;
  requireState(
    labels?.['servermon.database'] === id && labels['servermon.kind'] === kind,
    'Container ownership mismatch'
  );
  const ports = info.HostConfig.PortBindings ?? {};
  const internal = kind === 'db' ? db.internalPort : db.templateId === 'mysql' ? 80 : 8081;
  const port = ports[internal + '/tcp'];
  requireState(
    Object.keys(ports).length === 1 &&
      port?.length === 1 &&
      port[0].HostIp === '127.0.0.1' &&
      port[0].HostPort === String(kind === 'db' ? db.port : db.explorerPort),
    'Unexpected Docker binding'
  );
  if (kind === 'db') {
    requireState(!db.containerId || db.containerId === info.Id, 'Container generation mismatch');
    requireState(
      info.Mounts.some(
        (m) =>
          m.Source === db.dataPath &&
          m.Destination === getDatabaseTemplate(db.templateId).dataMountPath
      ),
      'Database storage mismatch'
    );
  }
  return info;
}
export async function inspect(db: IManagedDatabase, kind: 'db' | 'explorer' = 'db') {
  const raw = await docker(['container', 'inspect', nameFor(instanceId(db), kind)]);
  return raw ? verifyContainer(raw, db, kind) : null;
}
export function labels(id: string, kind: string) {
  return ['--label', 'servermon.database=' + id, '--label', 'servermon.kind=' + kind];
}
export async function network(db: IManagedDatabase, remove = false) {
  const id = instanceId(db);
  const name = nameFor(id, 'network');
  const raw = await docker(['network', 'inspect', name]);
  if (!raw) {
    if (!remove) await docker(['network', 'create', ...labels(id, 'network'), name]);
    return name;
  }
  const info = JSON.parse(raw)[0];
  requireState(
    info.Labels?.['servermon.database'] === id && info.Labels['servermon.kind'] === 'network',
    'Network ownership mismatch'
  );
  if (remove) await docker(['network', 'rm', info.Id]);
  return name;
}
export async function removeExplorer(db: IManagedDatabase) {
  const existing = await inspect(db, 'explorer');
  if (existing) await docker(['rm', '-f', existing.Id]);
  db.explorerStatus = 'stopped';
  db.explorerPort = undefined;
  db.explorerOwner = undefined;
  db.explorerLastAccessedAt = undefined;
  db.explorerLogs = [];
}

// Docker's volume filter can miss a host bind path. Inspect only mount metadata,
// including stopped containers which could later be restarted.
export async function checkExclusiveMount(dir: string, except?: string) {
  const ids = (await docker(['ps', '-aq', '--no-trunc']))
    .split('\n')
    .filter((id) => id && id !== except);
  for (let i = 0; i < ids.length; i += 50) {
    const raw = await docker([
      'inspect',
      '--type',
      'container',
      '--format',
      '{{json .Mounts}}',
      ...ids.slice(i, i + 50),
    ]);
    const rows = raw.split('\n');
    requireState(rows.length === ids.slice(i, i + 50).length, 'Incomplete Docker inventory');
    for (const row of rows) {
      for (const mount of z.array(z.object({ Source: z.string() })).parse(JSON.parse(row))) {
        if (!path.isAbsolute(mount.Source)) continue;
        const source = path.resolve(mount.Source);
        requireState(
          !(
            source === dir ||
            source === '/' ||
            source.startsWith(dir + '/') ||
            dir.startsWith(source + '/')
          ),
          'Another container references this storage'
        );
      }
    }
  }
}
