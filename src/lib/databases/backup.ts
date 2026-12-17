import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  type FileHandle,
} from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { probeEngine, type EngineInput } from './engine';
import { backupTool, runBackupTool } from './backupTools';
import { getDatabasesRoot } from './templates';

const backupId = z.uuid();
const summarySchema = z.object({
  id: backupId,
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime(),
  templateId: z.enum(['postgres', 'mongo', 'mysql']),
  version: z.string(),
  databaseName: z.string(),
  tool: z.string(),
  consistency: z.string(),
  keyId: z.string(),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  retention: z.number().int().min(1).max(365),
  restoredAt: z.iso.datetime().optional(),
  restoreMs: z.number().int().nonnegative().optional(),
});
export type BackupSummary = z.infer<typeof summarySchema>;

const manifestSchema = z.object({
  format: z.literal(1),
  source: z.string(),
  location: z.string(),
  container: z.string(),
  identity: z.string(),
  summary: summarySchema,
});
type Manifest = z.infer<typeof manifestSchema>;

const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const location = (input: EngineInput) => digest(path.resolve(input.dataPath));
const invalid = () => new Error('Database backup integrity check failed');

function keyring() {
  const key = process.env.SERVERMON_DATABASE_BACKUP_KEY;
  if (!key) throw new Error('Configure SERVERMON_DATABASE_BACKUP_KEY for encrypted backups');
  const old = process.env.SERVERMON_DATABASE_BACKUP_OLD_KEYS;
  return [key, ...(old ? old.split(',') : [])].map((value) => {
    if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error('Backup keys must be 32 bytes in hex');
    if (value.toLowerCase() === process.env.SERVERMON_DATABASE_KEY?.toLowerCase())
      throw new Error('Use separate database and backup keys');
    const secret = Buffer.from(value, 'hex');
    return { secret, keyId: digest(secret).slice(0, 16) };
  });
}

export async function checkBackupStorage() {
  keyring();
  await directory('preflight');
}

async function directory(id: string, create = false) {
  const root = process.env.SERVERMON_DATABASE_BACKUP_ROOT;
  if (!root || !path.isAbsolute(root))
    throw new Error('Configure an absolute SERVERMON_DATABASE_BACKUP_ROOT');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid database ID');
  // Never create the configured mount point. A missing remote volume must not
  // silently redirect encrypted backups to a local data directory.
  if (!(await lstat(root)).isDirectory()) throw new Error('Backup root must be a directory');
  const canonicalRoot = await realpath(root);
  const relative = path.relative(path.resolve(getDatabasesRoot()), canonicalRoot);
  if (relative !== '..' && !relative.startsWith('..' + path.sep))
    throw new Error('Keep backups outside the database storage tree');
  const dir = path.join(canonicalRoot, id);
  if (create)
    await mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
  const entry = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (entry && !entry.isDirectory()) throw new Error('Invalid database backup directory');
  return dir;
}

async function writeManifest(dir: string, manifest: Manifest, secret: Buffer) {
  const payload = JSON.stringify(manifest);
  const mac = createHmac('sha256', secret).update(payload).digest('hex');
  const temp = path.join(dir, randomUUID() + '.part');
  try {
    const file = await open(temp, 'wx', 0o600);
    try {
      await file.writeFile(JSON.stringify({ payload, mac }));
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path.join(dir, manifest.summary.id + '.json'));
    // Commit the directory entry before retention can remove a previous backup.
    const parent = await open(dir, 'r');
    try {
      await parent.sync();
    } finally {
      await parent.close();
    }
  } finally {
    await rm(temp, { force: true });
  }
}

async function readManifest(dir: string, id: string) {
  const file = await open(
    path.join(dir, backupId.parse(id) + '.json'),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 16384) throw invalid();
    const { payload, mac } = z
      .object({ payload: z.string(), mac: z.string().regex(/^[0-9a-f]{64}$/) })
      .parse(JSON.parse(await file.readFile('utf8')));
    const key = keyring().find(({ secret }) =>
      timingSafeEqual(
        createHmac('sha256', secret).update(payload).digest(),
        Buffer.from(mac, 'hex')
      )
    );
    if (!key) throw invalid();
    const manifest = manifestSchema.parse(JSON.parse(payload));
    if (
      manifest.source !== path.basename(dir) ||
      manifest.summary.id !== id ||
      manifest.summary.keyId !== key.keyId
    )
      throw invalid();
    return { manifest, secret: key.secret };
  } finally {
    await file.close();
  }
}

export async function listBackups(id: string): Promise<BackupSummary[]> {
  if (!process.env.SERVERMON_DATABASE_BACKUP_ROOT) return [];
  const dir = await directory(id);
  const files = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const list: BackupSummary[] = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const { manifest } = await readManifest(dir, file.slice(0, -5));
    list.push(manifest.summary);
  }
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// Each archive gets a fresh derived key. Authenticate fixed-size frames individually
// before passing plaintext to an engine, even if off-host storage changes mid-read.
const frameSize = 1024 * 1024;
const tagSize = 16;
const archiveKey = (secret: Buffer, id: string) =>
  Buffer.from(hkdfSync('sha256', secret, id, 'servermon/database-backup/v1', 32));
function nonce(index: number) {
  const iv = Buffer.alloc(12);
  iv.writeUInt32BE(index, 8);
  return iv;
}

async function* encrypt(stream: AsyncIterable<Buffer>, key: Buffer) {
  let index = 0;
  const block = Buffer.allocUnsafe(frameSize);
  let used = 0;
  function seal() {
    const cipher = createCipheriv('aes-256-gcm', key, nonce(index++));
    const data = cipher.update(block.subarray(0, used));
    used = 0;
    return Buffer.concat([data, cipher.final(), cipher.getAuthTag()]);
  }
  for await (const chunk of stream) {
    let offset = 0;
    while (offset < chunk.length) {
      const count = chunk.copy(block, used, offset);
      offset += count;
      used += count;
      if (used === frameSize) yield seal();
    }
  }
  if (used) yield seal();
}

async function* decrypt(file: FileHandle, summary: BackupSummary, key: Buffer) {
  const hash = createHash('sha256');
  const block = Buffer.allocUnsafe(frameSize + tagSize);
  let index = 0;
  let position = 0;
  const status = await file.stat();
  if (!status.isFile() || status.size !== summary.bytes) throw invalid();
  while (position < summary.bytes) {
    const length = Math.min(block.length, summary.bytes - position);
    let used = 0;
    while (used < length) {
      const { bytesRead } = await file.read(block, used, length - used, position);
      if (!bytesRead) throw invalid();
      position += bytesRead;
      used += bytesRead;
    }
    hash.update(block.subarray(0, length));
    const decipher = createDecipheriv('aes-256-gcm', key, nonce(index++));
    decipher.setAuthTag(block.subarray(length - tagSize, length));
    yield Buffer.concat([decipher.update(block.subarray(0, length - tagSize)), decipher.final()]);
  }
  if (hash.digest('hex') !== summary.sha256) throw invalid();
}

async function recover(source: string, id: string, target?: EngineInput) {
  const started = Date.now();
  const dir = await directory(source);
  const { manifest, secret } = await readManifest(dir, id);
  const { summary } = manifest;
  if (
    target &&
    (!target.fresh ||
      location(target) === manifest.location ||
      digest(target.containerId ?? target.containerName) === manifest.container ||
      digest(target.username) !== manifest.identity ||
      target.templateId !== summary.templateId ||
      target.version !== summary.version ||
      target.databaseName !== summary.databaseName)
  ) {
    throw new Error(
      'Restore requires a fresh, separate instance with a matching engine, version and database name'
    );
  }
  const file = await open(
    path.join(dir, id + '.enc'),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const key = archiveKey(secret, id);
    // Check the complete archive before running even one statement on the target.
    for await (const _block of decrypt(file, summary, key)) {
      /* verify only */
    }
    if (target) {
      await runBackupTool(target, { load: decrypt(file, summary, key) });
      await probeEngine(target);
      summary.restoredAt = new Date().toISOString();
      summary.restoreMs = Date.now() - started;
      await writeManifest(dir, manifest, secret);
    }
    return summary;
  } finally {
    await file.close();
  }
}

export function verifyBackup(source: string, id: string): Promise<BackupSummary> {
  return recover(source, id);
}

export async function restoreBackup(
  source: string,
  id: string,
  target: EngineInput
): Promise<void> {
  await recover(source, id, target);
}

export async function createBackup(
  input: EngineInput & { id: string; retention?: number }
): Promise<BackupSummary> {
  const retention = summarySchema.shape.retention.parse(input.retention ?? 7);
  const [{ keyId, secret }] = keyring();
  const dir = await directory(input.id, true);
  const id = randomUUID();
  const key = archiveKey(secret, id);
  const tool = await backupTool(input);
  const createdAt = new Date().toISOString();
  const hash = createHash('sha256');
  const archive = path.join(dir, id + '.enc');
  let bytes = 0;
  let summary: BackupSummary;
  const file = await open(archive, 'wx+', 0o600);
  try {
    try {
      await runBackupTool(input, {
        async save(stream) {
          for await (const frame of encrypt(stream, key)) {
            hash.update(frame);
            bytes += frame.length;
            await file.writeFile(frame);
          }
        },
      });
      if (!bytes) throw new Error('Refusing empty database backup');
      await file.sync();
      summary = summarySchema.parse({
        id,
        createdAt,
        completedAt: new Date().toISOString(),
        templateId: input.templateId,
        version: input.version,
        databaseName: input.databaseName,
        ...tool,
        keyId,
        bytes,
        sha256: hash.digest('hex'),
        retention,
      });
      for await (const _block of decrypt(file, summary, key)) {
        /* verify before publishing */
      }
    } finally {
      await file.close();
    }
  } catch (error) {
    await rm(archive, { force: true });
    throw error;
  }
  await writeManifest(
    dir,
    {
      format: 1,
      source: input.id,
      location: location(input),
      container: digest(input.containerId ?? input.containerName),
      identity: digest(input.username),
      summary,
    },
    secret
  );
  const previous = (await listBackups(input.id)).filter((item) => item.id !== id);
  for (const expired of previous.slice(retention - 1)) {
    await rm(path.join(dir, expired.id + '.json'));
    await rm(path.join(dir, expired.id + '.enc'));
  }
  return summary;
}

export function backupDue(
  last: Date | string | undefined,
  intervalHours: number,
  now = new Date()
): boolean {
  return (
    Number.isFinite(intervalHours) &&
    intervalHours > 0 &&
    (!last || now.getTime() - new Date(last).getTime() >= intervalHours * 3600000)
  );
}
