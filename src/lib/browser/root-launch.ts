import { execFileSync } from 'node:child_process';
import { chmod, chown, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Keep Chromium and its sandbox unprivileged even when the ServerMon service is root.
export async function prepareRootBrowser(executable: string) {
  const user = process.env.SERVERMON_BROWSER_USER || 'nobody';
  if (!/^[a-z_][a-z0-9_-]*[$]?$/.test(user) || user === 'root')
    throw new Error('SERVERMON_BROWSER_USER must name an unprivileged system user.');
  const uid = Number(execFileSync('id', ['-u', user], { encoding: 'utf8' }).trim());
  const gid = Number(execFileSync('id', ['-g', user], { encoding: 'utf8' }).trim());
  if (!Number.isInteger(uid) || uid <= 0 || !Number.isInteger(gid))
    throw new Error('Browser user must be unprivileged.');
  const dir = await mkdtemp(join(tmpdir(), 'servermon-browser-'));
  try {
    await chmod(dir, 0o755);
    const profile = join(dir, 'profile');
    await mkdir(profile, { mode: 0o700 });
    await chown(profile, uid, gid);
    const wrapper = join(dir, 'chromium');
    const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
    await writeFile(
      wrapper,
      `#!/bin/sh\nexec /usr/sbin/runuser -u ${quote(user)} -- /usr/bin/env HOME=${quote(profile)} ${quote(executable)} "$@"\n`,
      { mode: 0o755 }
    );
    return { profile, wrapper, cleanup: () => rm(dir, { recursive: true, force: true }) };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
