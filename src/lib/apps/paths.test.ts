/** @vitest-environment node */
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getAppRepositoryRoot,
  getAppRoot,
  getAppsRoot,
  getReleaseRoot,
  isGitSubfolder,
  resolveGitSubfolder,
} from './paths';

describe('apps path helpers', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defaults managed apps to persistent server state outside release symlinks', () => {
    vi.stubEnv('SERVERMON_APPS_ROOT', '');

    expect(getAppsRoot()).toBe('/var/lib/servermon/apps');
    expect(getAppRoot('LifeOS')).toBe('/var/lib/servermon/apps/lifeos');
  });

  it('allows operators to override the managed apps root', () => {
    vi.stubEnv('SERVERMON_APPS_ROOT', '/srv/servermon-apps');

    expect(getAppsRoot()).toBe('/srv/servermon-apps');
    expect(getAppRoot('LifeOS')).toBe('/srv/servermon-apps/lifeos');
  });

  it('keeps git repository checkouts outside release directories', () => {
    vi.stubEnv('SERVERMON_APPS_ROOT', '/srv/servermon-apps');

    expect(getAppRepositoryRoot('LifeOS')).toBe('/srv/servermon-apps/lifeos/repository');
  });

  it('keeps releases under the sanitized app-specific release directory', () => {
    vi.stubEnv('SERVERMON_APPS_ROOT', '/srv/servermon-apps');

    expect(getReleaseRoot('LifeOS', '2026-05-09T2345')).toBe(
      '/srv/servermon-apps/lifeos/releases/2026-05-09T2345'
    );
  });

  it('supports an explicit apps root for release paths', () => {
    expect(getReleaseRoot('Admin Panel', 'release-7', '/mnt/apps')).toBe(
      '/mnt/apps/admin-panel/releases/release-7'
    );
  });

  it('rejects release ids with forward slash path separators', () => {
    expect(() => getReleaseRoot('LifeOS', 'stable/next', '/srv/apps')).toThrow(
      'Release id must be a safe directory name'
    );
  });

  it('rejects release ids with backslash path separators', () => {
    expect(() => getReleaseRoot('LifeOS', String.raw`stable\next`, '/srv/apps')).toThrow(
      'Release id must be a safe directory name'
    );
  });

  it('rejects release ids with parent directory traversal', () => {
    expect(() => getReleaseRoot('LifeOS', '../stable', '/srv/apps')).toThrow(
      'Release id must be a safe directory name'
    );
  });

  it('rejects blank release ids', () => {
    expect(() => getReleaseRoot('LifeOS', '   ', '/srv/apps')).toThrow(
      'Release id must be a safe directory name'
    );
  });

  it('allows release ids with timestamp and semantic separators', () => {
    expect(getReleaseRoot('LifeOS', '20260517-054555.908_release-7', '/srv/apps')).toBe(
      '/srv/apps/lifeos/releases/20260517-054555.908_release-7'
    );
  });

  it('accepts a release id at the 128-character limit', () => {
    const id = 'a'.repeat(128);
    expect(getReleaseRoot('LifeOS', id, '/srv/apps')).toBe(`/srv/apps/lifeos/releases/${id}`);
  });

  it('rejects release ids longer than 128 characters', () => {
    expect(() => getReleaseRoot('LifeOS', 'a'.repeat(129), '/srv/apps')).toThrow(
      'Release id must be a safe directory name'
    );
  });

  it('rejects release ids with surrounding whitespace', () => {
    for (const id of [' release', 'release ', 'release\n']) {
      expect(() => getReleaseRoot('LifeOS', id, '/srv/apps')).toThrow(
        'Release id must be a safe directory name'
      );
    }
  });

  it('rejects release ids beginning with punctuation', () => {
    for (const id of ['.release', '_release', '-release']) {
      expect(() => getReleaseRoot('LifeOS', id, '/srv/apps')).toThrow(
        'Release id must be a safe directory name'
      );
    }
  });

  it('rejects consecutive dots even within a release id', () => {
    expect(() => getReleaseRoot('LifeOS', 'release..next', '/srv/apps')).toThrow(
      'Release id must be a safe directory name'
    );
  });

  it('rejects control characters in release ids', () => {
    expect(() => getReleaseRoot('LifeOS', 'release\0next', '/srv/apps')).toThrow(
      'Release id must be a safe directory name'
    );
  });

  it('sanitizes app slugs consistently across roots', () => {
    expect(getAppRoot('My_Custom App!', '/srv/apps')).toBe('/srv/apps/my-custom-app');
    expect(getAppRepositoryRoot('My_Custom App!', '/srv/apps')).toBe(
      '/srv/apps/my-custom-app/repository'
    );
    expect(getReleaseRoot('My_Custom App!', 'r1', '/srv/apps')).toBe(
      '/srv/apps/my-custom-app/releases/r1'
    );
  });
});

describe('git subfolder paths', () => {
  it.each([
    '',
    '/absolute',
    'C:/projects/app',
    'C:projects/app',
    'c:app',
    '../outside',
    'src/../outside',
    'src/.',
    'src//nested',
    '.git/config',
    'src/.git',
    'src/.git/hooks',
    String.raw`src\nested`,
    'src/\0nested',
  ])('rejects unsafe subfolder %j', (subfolder) => {
    expect(isGitSubfolder(subfolder)).toBe(false);
  });

  it('accepts and resolves nested directories', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'servermon-paths-'));
    try {
      await mkdir(path.join(root, 'src', 'nested'), { recursive: true });
      expect(isGitSubfolder('src/nested')).toBe(true);
      await expect(resolveGitSubfolder(root, 'src/nested')).resolves.toBe(
        path.join(root, 'src', 'nested')
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects symbolic links in intermediate directories', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'servermon-paths-'));
    try {
      await mkdir(path.join(root, 'real', 'nested'), { recursive: true });
      await symlink(path.join(root, 'real'), path.join(root, 'link'));
      await expect(resolveGitSubfolder(root, 'link/nested')).rejects.toThrow(
        'Git subfolder must be a directory without symbolic links'
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a symbolic link as the final directory', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'servermon-paths-'));
    try {
      await mkdir(path.join(root, 'real'));
      await symlink(path.join(root, 'real'), path.join(root, 'link'));
      await expect(resolveGitSubfolder(root, 'link')).rejects.toThrow(
        'Git subfolder must be a directory without symbolic links'
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects dangling symbolic links', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'servermon-paths-'));
    try {
      await symlink(path.join(root, 'missing'), path.join(root, 'link'));
      await expect(resolveGitSubfolder(root, 'link')).rejects.toThrow(
        'Git subfolder must be a directory without symbolic links'
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a file in an intermediate component', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'servermon-paths-'));
    try {
      await writeFile(path.join(root, 'file'), 'content');
      await expect(resolveGitSubfolder(root, 'file/nested')).rejects.toThrow(
        'Git subfolder must be a directory without symbolic links'
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('accepts directory names that resemble reserved components', () => {
    expect(isGitSubfolder('.github/git.config/...')).toBe(true);
  });

  it('rejects trailing separators in subfolders', () => {
    expect(isGitSubfolder('src/nested/')).toBe(false);
  });

  it('rejects files and missing directories', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'servermon-paths-'));
    try {
      await writeFile(path.join(root, 'file'), 'content');
      await expect(resolveGitSubfolder(root, 'file')).rejects.toThrow(
        'Git subfolder must be a directory without symbolic links'
      );
      await expect(resolveGitSubfolder(root, 'missing')).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects invalid subfolders before accessing the filesystem', async () => {
    await expect(resolveGitSubfolder('/missing-root', '../outside')).rejects.toThrow(
      'Invalid Git subfolder'
    );
  });
});
