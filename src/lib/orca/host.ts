import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const control = '/usr/local/libexec/servermon-orca-control';
export const dedicated = 'servermon-orca';

export async function hostCommand(
  user: string,
  action: string,
  argument?: string,
  timeout = 15000
) {
  const root = process.getuid?.() === 0;
  const args = [user, action, ...(argument ? [argument] : [])];
  const { stdout } = await exec(
    root ? control : '/usr/bin/sudo',
    root ? args : ['-n', '--', control, ...args],
    {
      env: {
        NODE_ENV: 'production',
        PATH: '/usr/sbin:/usr/bin:/sbin:/bin',
        LC_ALL: 'C',
        ...(root ? { SUDO_UID: '0' } : {}),
      },
      timeout,
      maxBuffer: 65536,
      cwd: '/',
      encoding: 'utf8',
    }
  );
  return stdout.trim();
}

// Only installed helpers decide which accounts are delegated to the web service.
export async function hostOptions() {
  if (process.platform !== 'linux' || !['x64', 'arm64'].includes(process.arch))
    return { users: [], issue: 'Managed setup requires an AMD64 or ARM64 Linux host.' };
  const passwd = await readFile('/etc/passwd', 'utf8');
  const candidates = passwd
    .split('\n')
    .map((row) => row.split(':'))
    .filter(
      ([name, , uid, , , home]) =>
        name === dedicated ||
        (name === 'root' && uid === '0' && home === '/root') ||
        (Number(uid) >= 1000 &&
          Number(uid) < 60000 &&
          home.startsWith('/home/') &&
          /^[a-z_][a-z0-9_-]{0,31}$/.test(name))
    )
    .map(([name]) => name);
  const users: string[] = [];
  for (const user of candidates) {
    if (
      await hostCommand(user, 'check', undefined, 3000).then(
        () => true,
        () => false
      )
    )
      users.push(user);
  }
  const order = (name: string) => (name === 'root' ? 2 : name === dedicated ? 1 : 0);
  users.sort((a, b) => order(a) - order(b));
  return {
    users,
    issue: users.length
      ? undefined
      : 'Install this ServerMon release with the Linux installer on a systemd host with apt and cgroup v2. The Orca helper or an eligible account is unavailable.',
  };
}

export async function fleetOrigin() {
  // Never return the unit contents or the agent's pairing token.
  const unit = await readFile('/etc/systemd/system/servermon-agent.service', 'utf8').catch(
    () => ''
  );
  const raw = unit.match(
    /^Environment=FLEET_AGENT_HUB_URL=(https:\/\/[a-zA-Z0-9.-]+(?::\d+)?)\/?$/m
  )?.[1];
  if (raw && URL.canParse(raw)) return new URL(raw).origin;
}
