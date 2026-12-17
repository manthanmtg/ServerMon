// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { backupDue, createBackup, listBackups, restoreBackup, verifyBackup } from './backup';
import { probeEngine, type EngineInput } from './engine';
import { runBackupTool } from './backupTools';

vi.mock('./engine', () => ({ probeEngine: vi.fn() }));
vi.mock('./backupTools', () => ({
  backupTool: vi.fn(async () => ({ tool: 'pg_dump 17.6', consistency: 'snapshot' })),
  runBackupTool: vi.fn(),
}));

const source: EngineInput & { id: string } = {
  id: 'abc',
  templateId: 'postgres',
  databaseName: 'app',
  username: 'db_user',
  password: 'test-password',
  adminPassword: 'test-admin',
  dataPath: '/source',
  containerName: 'source',
  host: 'localhost',
  sslMode: 'require',
  version: '17',
  image: 'postgres:17',
  fresh: false,
};
const target = { ...source, dataPath: '/recovered', containerName: 'recovered', fresh: true };
const raw = Buffer.concat([Buffer.from('private archive'), randomBytes(2100000)]);
let root: string;
let restored: Buffer | undefined;
const key = randomBytes(32).toString('hex');
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'recovery-')));
  vi.stubEnv('SERVERMON_DATABASE_BACKUP_KEY', key);
  vi.stubEnv('SERVERMON_DATABASE_BACKUP_ROOT', root);
  restored = undefined;
  vi.mocked(runBackupTool).mockImplementation(async (_, operation) => {
    if ('save' in operation)
      await operation.save(Readable.from([raw.subarray(0, 121), raw.subarray(121)]));
    else {
      const chunks = [];
      for await (const chunk of operation.load) chunks.push(chunk);
      restored = Buffer.concat(chunks);
    }
  });
});
afterEach(async () => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('streams multiple authenticated frames, rotates keys and records only probed restores', async () => {
  const backup = await createBackup(source);
  const file = await readFile(path.join(root, source.id, backup.id + '.enc'));
  expect(file.length).toBe(backup.bytes);
  expect(file.includes('private archive')).toBe(false);
  expect(JSON.stringify(await listBackups(source.id))).not.toContain(source.password);
  vi.stubEnv('SERVERMON_DATABASE_BACKUP_KEY', randomBytes(32).toString('hex'));
  await expect(verifyBackup(source.id, backup.id)).rejects.toThrow();
  vi.stubEnv('SERVERMON_DATABASE_BACKUP_OLD_KEYS', key);
  vi.mocked(probeEngine).mockRejectedValueOnce(new Error('authentication failed'));
  await expect(restoreBackup(source.id, backup.id, target)).rejects.toThrow();
  expect((await verifyBackup(source.id, backup.id)).restoredAt).toBeUndefined();
  await restoreBackup(source.id, backup.id, target);
  expect(restored?.equals(raw)).toBe(true);
  expect((await listBackups(source.id))[0].restoredAt).toBeTruthy();
});

it('rejects changed ciphertext and modified metadata before starting the importer', async () => {
  const backup = await createBackup(source);
  const archive = path.join(root, source.id, backup.id + '.enc');
  const file = await readFile(archive);
  file[file.length - 1] ^= 1;
  await writeFile(archive, file);
  await expect(restoreBackup(source.id, backup.id, target)).rejects.toThrow();
  const metadata = path.join(root, source.id, backup.id + '.json');
  await writeFile(
    metadata,
    (await readFile(metadata, 'utf8')).replace(backup.sha256, '0'.repeat(64))
  );
  await expect(listBackups(source.id)).rejects.toThrow();
  expect(runBackupTool).toHaveBeenCalledTimes(1);
});

it('rejects in-place, mismatched and unsafe restore paths', async () => {
  const backup = await createBackup(source);
  for (const mismatch of [
    { fresh: false },
    { version: '16' },
    { username: 'other' },
    { dataPath: '/source' },
  ]) {
    await expect(restoreBackup(source.id, backup.id, { ...target, ...mismatch })).rejects.toThrow(
      /fresh/
    );
  }
  await expect(restoreBackup('../abc', backup.id, target)).rejects.toThrow();
  await expect(restoreBackup(source.id, '../../outside', target)).rejects.toThrow();
  await symlink(root, path.join(root, 'link'));
  await expect(createBackup({ ...source, id: 'link' })).rejects.toThrow();
  expect(runBackupTool).toHaveBeenCalledTimes(1);
});

it('keeps the previous copy on failures and prunes only after a successful read back', async () => {
  const input = { ...source, retention: 1 };
  const first = await createBackup(input);
  vi.mocked(runBackupTool).mockRejectedValueOnce(new Error('disk full'));
  await expect(createBackup(input)).rejects.toThrow();
  expect(await listBackups(source.id)).toEqual([first]);
  const latest = await createBackup(input);
  expect(await listBackups(source.id)).toEqual([latest]);
  expect((await readdir(path.join(root, source.id))).sort()).toEqual([
    latest.id + '.enc',
    latest.id + '.json',
  ]);
});

it('fails closed with no independent key or mount and honors disabled and due schedules', async () => {
  vi.stubEnv('SERVERMON_DATABASE_KEY', key);
  await expect(createBackup(source)).rejects.toThrow(/separate/);
  vi.stubEnv('SERVERMON_DATABASE_KEY', undefined);
  vi.stubEnv('SERVERMON_DATABASES_ROOT', root);
  await expect(createBackup(source)).rejects.toThrow(/outside/);
  vi.stubEnv('SERVERMON_DATABASE_BACKUP_ROOT', path.join(root, 'unmounted'));
  await expect(createBackup(source)).rejects.toThrow();
  vi.stubEnv('SERVERMON_DATABASE_BACKUP_KEY', '');
  await expect(createBackup(source)).rejects.toThrow(/KEY/);
  expect(runBackupTool).not.toHaveBeenCalled();
  const now = new Date('2026-10-01T12:00:00Z');
  expect(backupDue(undefined, 0, now)).toBe(false);
  expect(backupDue(undefined, 3, now)).toBe(true);
  expect(backupDue('2026-10-01T09:00:00Z', 3, now)).toBe(true);
  expect(backupDue('2026-10-01T09:00:01Z', 3, now)).toBe(false);
});
