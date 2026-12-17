/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, realpath, mkdir, rm, symlink, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataRootSchema } from '@/modules/databases/storage';
import type { IManagedDatabase } from '@/models/ManagedDatabase';
import { checkPath, inspectDataRoot } from './runtime';
import { getDatabaseDataPath } from './templates';

const id = 'a'.repeat(24);
describe('database storage selection', () => {
  let dir: string;
  let root: string;
  beforeEach(async () => {
    dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'servermon-storage-')));
    root = path.join(dir, 'disk');
    await mkdir(root, { mode: 0o700 });
    vi.stubEnv('SERVERMON_DATABASE_KEY', 'a'.repeat(64));
    vi.stubEnv('SERVERMON_DATABASE_BACKUP_ROOT', path.join(dir, 'backups'));
    vi.stubEnv('SERVERMON_DATABASES_ROOT', path.join(dir, 'default'));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });
  async function instance() {
    return {
      _id: id,
      dataPath: getDatabaseDataPath(id, root),
      dataRoot: root,
      dataRootPin: await inspectDataRoot(root),
    } as unknown as IManagedDatabase;
  }
  it('normalizes a trailing slash and rejects traversal, nested instances, system and Docker mount syntax', () => {
    expect(dataRootSchema.parse('/data/')).toBe('/data');
    for (const invalid of [
      '',
      '/',
      '//',
      'relative',
      '/data//db',
      '/data/../etc',
      '/etc',
      '/dev/sda',
      '/data/' + id + '/data',
      '/data:/host',
      '/data,ro',
      '/data\n',
    ]) {
      expect(dataRootSchema.safeParse(invalid).success, invalid).toBe(false);
    }
  });
  it('keeps the default storage layout for existing instances without a custom root', async () => {
    const dataPath = getDatabaseDataPath(id);
    const db = { _id: id, dataPath } as unknown as IManagedDatabase;
    await checkPath(db, true);
    expect(existsSync(path.join(dir, 'default', id, 'data'))).toBe(true);
  });
  it('refuses missing roots, aliases and overlapping backup directories', async () => {
    await symlink(root, path.join(dir, 'alias'));
    await expect(inspectDataRoot(path.join(dir, 'alias'))).rejects.toThrow();
    await expect(inspectDataRoot(path.join(dir, 'missing'))).rejects.toThrow();
    expect(existsSync(path.join(dir, 'missing'))).toBe(false);
    for (const backup of [dir, root, path.join(root, 'backups')]) {
      vi.stubEnv('SERVERMON_DATABASE_BACKUP_ROOT', backup);
      await expect(inspectDataRoot(root)).rejects.toThrow();
    }
  });
  it('does not deploy onto a substituted mount or reuse an existing folder', async () => {
    const db = await instance();
    await rename(root, root + '-old');
    await mkdir(root, { mode: 0o700 });
    await expect(checkPath(db, true)).rejects.toThrow('selected disk changed');
    expect(existsSync(db.dataPath)).toBe(false);
    await mkdir(path.dirname(db.dataPath), { mode: 0o700 });
    await expect(checkPath(db, true)).rejects.toThrow('ownership');
    expect(existsSync(db.dataPath)).toBe(false);
  });
  it('checks the exact path and signed ownership marker again after deployment', async () => {
    const db = await instance();
    await checkPath(db, true);
    await checkPath(db);
    await expect(checkPath({ ...db, dataPath: root } as IManagedDatabase)).rejects.toThrow(
      'Unexpected database directory'
    );
    await writeFile(path.join(root, id, '.servermon-instance'), 'b'.repeat(64));
    await expect(checkPath(db)).rejects.toThrow('ownership');
  });
});
