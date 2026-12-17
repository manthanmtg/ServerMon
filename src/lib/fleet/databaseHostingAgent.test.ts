// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensurePrerequisites, hostEnvironment } from './databaseHostingAgent';
import { hostReport } from './hostingProtocol';
import { ManagedTunnel } from '../databases/managedTunnel';
import { TunnelHub } from '../databases/gatewayTunnel';

const id = '0123456789abcdef01234567';
const file = '/etc/servermon/database-hosting/transport.json';
it('keeps host-specific keys stable across retries and preserves explicit settings', () => {
  const first = hostEnvironment('', undefined, id, file);
  const second = hostEnvironment('', first.text, id, file);
  expect(first).toEqual(second);
  const keys = first.text.match(/[0-9a-f]{64}/g)!;
  expect(keys).toHaveLength(2);
  expect(keys[0] === keys[1]).toBe(false);
  expect(first.localBackup).toBe(true);
  const manual = hostEnvironment(
    'SERVERMON_DATABASE_KEY=' + keys[0] + '\nSERVERMON_DATABASE_BACKUP_ROOT=/mnt/private/records',
    undefined,
    id,
    file
  );
  expect(manual.localBackup).toBe(false);
  expect(manual.text.includes(keys[0])).toBe(false);
  expect(manual.backup).toBe('/mnt/private/records');
  expect(() => hostEnvironment('', first.text, 'a'.repeat(24), file)).toThrow('conflict');
  expect(() => hostEnvironment('SERVERMON_DATABASE_KEY=' + keys[1], first.text, id, file)).toThrow(
    'conflict'
  );
  expect(() => hostEnvironment('SERVERMON_DB_TUNNEL_CERT=/manual', undefined, id, file)).toThrow(
    'conflict'
  );
  expect(() =>
    hostEnvironment('SERVERMON_DATABASE_BACKUP_ROOT=' + first.data + '/dumps', undefined, id, file)
  ).toThrow('storage');
});
it('only installs missing prerequisites using fixed package commands', async () => {
  const run = vi.fn(async (binary: string, args: string[]) => {
    if (binary === 'docker' && args[0] === '--version') throw new Error();
    return '';
  });
  await ensurePrerequisites(run, true);
  expect(run.mock.calls.filter(([bin]) => bin === 'apt-get')).toEqual([
    ['apt-get', ['update']],
    ['apt-get', ['install', '--no-remove', '--no-install-recommends', '-y', 'docker.io']],
  ]);
  run.mockClear();
  await expect(ensurePrerequisites(run, false)).rejects.toThrow('packages');
  expect(run.mock.calls.some(([bin]) => bin === 'apt-get')).toBe(false);
});
it('reports unavailable Docker instead of marking the host ready', async () => {
  await expect(
    ensurePrerequisites(async (_bin, args) => {
      if (args[0] === 'info') throw new Error('private diagnostic');
      return '';
    }, true)
  ).rejects.toThrow('docker');
});

// Real isolated Linux filesystem and OpenSSL. Stub the two services instead
// of giving the test container a privileged Docker socket or systemd.
it.skipIf(process.env.DATABASE_HOSTING_DOCKER !== '1')(
  'provisions the systemd drop-in once, renews, and removes transport without losing data keys',
  async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'db-agent-test-'));
    const docker = (args: string[], input?: string) =>
      execFileSync('docker', args, { input, timeout: 60000, encoding: 'utf8' }).trim();
    const container = docker(['run', '--network=none', '-d', 'node:22-bookworm', 'sleep', '180']);
    const run = (cmd: string) => docker(['exec', container, 'bash', '-ec', cmd]);
    try {
      const bundle = path.join(dir, 'agent.cjs');
      execFileSync('pnpm', [
        'exec',
        'esbuild',
        'src/lib/fleet/databaseHostingAgent.ts',
        '--bundle',
        '--platform=node',
        '--outfile=' + bundle,
      ]);
      docker(['cp', bundle, container + ':/agent.cjs']);
      run(`mkdir -p /etc/servermon /var/lib/servermon
    touch /etc/servermon/env
    groupadd docker
    useradd -r -U servermon
    printf '#!/bin/sh\\nexit 0\\n' >/usr/local/bin/docker
    printf '#!/bin/sh\\nif [ "$1" = show ]; then echo servermon; else echo "$*" >>/changes; fi\\n' >/usr/local/bin/systemctl
    chmod +x /usr/local/bin/docker /usr/local/bin/systemctl`);
      const apply = (cmd: unknown) =>
        hostReport.parse(
          JSON.parse(
            docker(
              [
                'exec',
                '-i',
                container,
                'node',
                '-e',
                `
    const {DatabaseHostingAgent}=require('/agent.cjs');
    const a=new DatabaseHostingAgent('${id}','https://hub.example.com');
    const input=JSON.parse(require('fs').readFileSync(0));
    a.apply(input,true).then(()=>console.log(JSON.stringify(a.snapshot(true))));
  `,
              ],
              JSON.stringify(cmd)
            )
          )
        );
      const manager = new ManagedTunnel(
        new TunnelHub(
          async () => true,
          () => {}
        )
      );
      const generation = randomUUID();
      const request = apply({ generation, enabled: true });
      expect(request.phase).toBe('issuing');
      const grant = await manager.grant(id, generation, request.publicKey!);
      expect(apply({ generation, enabled: true, grant }).phase).toBe('configured');
      const checksum = run('sha256sum /etc/servermon/database-hosting/env');
      expect(run('stat -c %a /etc/servermon/database-hosting/env')).toBe('600');
      expect(run('stat -c %a ' + file)).toBe('640');
      run(
        'runuser -u servermon -- test -r ' +
          file +
          ' && ! runuser -u servermon -- test -r /etc/servermon/database-hosting/env'
      );
      const replacement = await manager.grant(id, randomUUID(), request.publicKey!);
      expect(apply({ generation, enabled: true, grant: replacement }).serial).toBe(
        replacement.serial
      );
      expect(run('cat /changes')).toBe('daemon-reload\nrestart servermon.service');
      expect(apply({ generation: randomUUID(), enabled: false }).phase).toBe('disabled');
      run('test ! -e ' + file);
      expect(run('sha256sum /etc/servermon/database-hosting/env')).toBe(checksum);
    } finally {
      docker(['rm', '-fv', container]);
      rmSync(dir, { force: true, recursive: true });
    }
  },
  90000
);
