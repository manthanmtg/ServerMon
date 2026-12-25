import path from 'node:path';
import { lstat } from 'node:fs/promises';
import { sanitizeAppSlug } from './rendering';

export function getAppsRoot(): string {
  return process.env.SERVERMON_APPS_ROOT || '/var/lib/servermon/apps';
}

export function getAppRoot(appSlug: string, appsRoot = getAppsRoot()): string {
  return path.join(appsRoot, sanitizeAppSlug(appSlug));
}

export function getAppRepositoryRoot(appSlug: string, appsRoot = getAppsRoot()): string {
  return path.join(getAppRoot(appSlug, appsRoot), 'repository');
}

function assertSafeReleaseId(releaseId: string): void {
  if (
    releaseId.trim() !== releaseId ||
    releaseId.includes('/') ||
    releaseId.includes('\\') ||
    releaseId.includes('..') ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(releaseId)
  ) {
    throw new Error('Release id must be a safe directory name');
  }
}

export function getReleaseRoot(
  appSlug: string,
  releaseId: string,
  appsRoot = getAppsRoot()
): string {
  assertSafeReleaseId(releaseId);
  return path.join(getAppRoot(appSlug, appsRoot), 'releases', releaseId);
}

export function isGitSubfolder(value: string): boolean {
  return (
    !value.includes('\\') &&
    !value.includes('\0') &&
    !/^[A-Za-z]:/.test(value) &&
    !path.win32.isAbsolute(value) &&
    value.split('/').every((part) => part && part !== '.' && part !== '..' && part !== '.git')
  );
}

export async function resolveGitSubfolder(root: string, subfolder: string): Promise<string> {
  if (!isGitSubfolder(subfolder)) throw new Error('Invalid Git subfolder');
  let folder = root;
  for (const part of subfolder.split('/')) {
    folder = path.join(folder, part);
    if (!(await lstat(folder)).isDirectory()) {
      throw new Error('Git subfolder must be a directory without symbolic links');
    }
  }
  return folder;
}
