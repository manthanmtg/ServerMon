/** @vitest-environment node */
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { release, type Config } from './config';
import { account, inspect, parseListener } from './runtime';

vi.hoisted(() => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'linux' } }));
});
const host = vi.hoisted(() => ({
  args: '',
  pid: 45,
  uid: 1000,
  passwd: '',
  version: '1.4.314',
  calls: [] as string[],
}));
vi.mock('node:os', () => ({
  userInfo: () => ({ uid: 0, homedir: '/root', username: 'root' }),
  hostname: () => 'test',
}));
vi.mock('node:child_process', () => ({
  execFile: (
    file: string,
    args: string[],
    _opts: unknown,
    callback: (error: null, output: { stdout: string; stderr: string }) => void
  ) => {
    const result = file.endsWith('/getent')
      ? host.passwd || 'fixture:x:1000:1000::/home/fixture:/bin/bash'
      : file.endsWith('/lsof')
        ? 'p45\nu' + host.uid + '\nf11\nn127.0.0.1:6768'
        : file.endsWith('/ps')
          ? '00:22 0.2 1000 ' + host.args
          : args.includes('--version')
            ? host.version
            : JSON.stringify({
                result: {
                  target: { kind: 'local' },
                  app: { pid: host.pid },
                  runtime: { appVersion: host.version },
                },
              });
    if (file.endsWith('/runuser')) host.calls.push(args.slice(0, 3).join(' '));
    // The promisified Node execFile API returns a pair of output streams.
    callback(null, { stdout: result, stderr: '' });
  },
}));
const cfg: Config = {
  owner: '1'.repeat(24),
  app: 'https://app.example.org',
  client: 'https://orca.example.org',
  user: 'fixture',
  port: 6768,
  gateway: 8919,
  mode: 'external',
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
  host.args =
    '/opt/node /fixture/orcad-server.js --bind 127.0.0.1 --port 6768 --refuse-public --web-client-root /fixture';
  host.pid = 45;
  host.uid = 1000;
  host.passwd = '';
  host.version = release;
  host.calls = [];
});
afterEach(() => vi.unstubAllGlobals());

it('uses the exact Linux root home only for guided managed installations', async () => {
  const config = { ...cfg, user: 'root', mode: 'managed' as const, guided: true as const };
  host.passwd = 'root:x:0:0:root:/root:/bin/bash';
  await expect(account(config)).resolves.toMatchObject({
    uid: 0,
    home: '/root',
    profile: '/root/.local/share/servermon-orca/profile',
  });
  expect(parseListener('p45\nu0\nf11\nn127.0.0.1:6768', 6768, 0)).toBe(45);
  await expect(account({ ...config, guided: undefined })).rejects.toThrow();
  await expect(account({ ...config, mode: 'external' })).rejects.toThrow();
  host.passwd = 'root:x:0:0:root:/home/fixture:/bin/bash';
  await expect(account(config)).rejects.toThrow();
  host.passwd = 'fixture:x:0:0:root:/root:/bin/bash';
  await expect(account({ ...config, user: 'fixture' })).rejects.toThrow();
});

it('identifies a server-only runtime without attempting to forward', async () => {
  host.args = host.args.split(' --web-client-root')[0];
  expect(await inspect(cfg)).toMatchObject({
    status: 'missing bundle',
    http: false,
    rpc: false,
    runtime: { pid: 45 },
  });
  expect(host.calls).toEqual(['-u fixture --']);
  expect(fetch).not.toHaveBeenCalled();
});
it('rejects foreign accounts, profiles and unrelated programs before any HTTP probe', async () => {
  host.uid = 2000;
  expect((await inspect(cfg)).status).toBe('conflict');
  host.uid = 1000;
  host.pid = 99;
  expect((await inspect(cfg)).status).toBe('conflict');
  host.pid = 45;
  host.args = '/bin/other';
  expect((await inspect(cfg)).status).toBe('conflict');
  expect(fetch).not.toHaveBeenCalled();
});
it('keeps the desktop installer and readiness pin in sync', async () => {
  const script = readFileSync('scripts/orca-service.sh', 'utf8');
  expect(script).toContain('version=' + release + '\n');
  host.version = '1.4.300';
  expect((await inspect(cfg)).status).toBe('incompatible');
  expect(fetch).not.toHaveBeenCalled();
});
it('coalesces slow status checks and distinguishes an initializing RPC server from a foreign PID', async () => {
  host.pid = 0;
  const pending = inspect(cfg);
  expect(inspect(cfg)).toBe(pending);
  expect(await pending).toMatchObject({ status: 'unhealthy', http: false, rpc: false });
  expect(host.calls).toHaveLength(2);
  expect(fetch).not.toHaveBeenCalled();
});
