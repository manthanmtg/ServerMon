// @vitest-environment node
import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, writeFile, readFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { createServer as httpServer } from 'node:http';
import { CLI_CLIENT_VERSION } from '@/lib/cli/contract';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import { expect, it, vi } from 'vitest';
import { listBackups } from './backup';
import { once } from 'node:events';
import { issueTunnelCertificates } from './tunnelTestFixtures';
import { hubInventory } from './hubInventory';
import { TunnelHub } from './gatewayTunnel';
import { ManagedTunnel } from './managedTunnel';
import { connectManaged } from './managedClient';
import { createServer as httpsServer } from 'node:https';
import { Server as SocketServer } from 'socket.io';
import { NextRequest } from 'next/server';
import { probeEngine, type EngineInput } from './engine';
import { engineInput } from './runtime';
import ManagedDatabase from '@/models/ManagedDatabase';

vi.mock('@/lib/session', () => ({
  getSession: async () => ({
    user: { id: '0123456789abcdef01234567' },
    auth_time: Date.now() / 1000,
  }),
}));
vi.mock('node:dns/promises', () => ({
  resolveSrv: async (name: string) =>
    name === '_postgresql._tcp.srv-orders.example.com'
      ? [
          {
            name: 'orders.example.com',
            priority: 0,
            weight: 0,
            port: Number(process.env.SERVERMON_DB_PUBLIC_PORTS),
          },
        ]
      : [],
  resolve4: async (host: string) => (host === 'orders.example.com' ? ['127.0.0.1'] : []),
  resolve6: async () => [],
}));
const run = promisify(execFile);
const secret = () => randomBytes(32).toString('hex');
async function docker(...args: string[]) {
  const { stdout } = await run('docker', args, { timeout: 60000 });
  return stdout.trim();
}
function pg(input: EngineInput, sql: string) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      'docker',
      [
        'exec',
        '-i',
        input.containerName,
        'bash',
        '-ec',
        'IFS= read -r PGPASSWORD; export PGPASSWORD PGSSLROOTCERT=/run/servermon/ca.crt PGSSLMODE=verify-full; exec psql -X -qAt -w -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$1" -d orders',
        'bash',
        input.username,
      ],
      (err, out) => (err ? reject(err) : resolve(out.trim()))
    );
    child.stdin?.end(input.password + '\n' + sql + '\n');
  });
}
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve)
  );
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (!address || typeof address === 'string') throw new Error('No test port');
  return address.port;
}

it.skipIf(process.env.DATABASE_JOBS_DOCKER !== '1')(
  'runs durable PostgreSQL jobs with isolated Mongo metadata, rotates credentials and gates purge on recovery',
  async () => {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'sm-jobs-')));
    const metadata = await docker('run', '-d', '-p', '127.0.0.1::27017', 'mongo:8');
    let connected = false;
    let disconnect: (() => void) | undefined;
    let server: ReturnType<typeof httpsServer> | undefined;
    let api: ReturnType<typeof httpServer> | undefined;
    let gateway: import('./gateway').DatabaseGateway | undefined;
    try {
      const port = (await docker('port', metadata, '27017/tcp')).split(':').at(-1);
      vi.stubEnv('MONGO_URI', 'mongodb://127.0.0.1:' + port + '/jobs');
      vi.stubEnv('SERVERMON_DATABASES_ROOT', path.join(root, 'databases'));
      const storage = path.join(root, 'custom data');
      const recoveryRoot = path.join(root, 'restores');
      await Promise.all(
        [storage, recoveryRoot, path.join(root, 'backups')].map((dir) =>
          mkdir(dir, { mode: 0o700 })
        )
      );
      await writeFile(path.join(storage, 'unrelated.txt'), 'preserved');
      vi.stubEnv('SERVERMON_DATABASE_BACKUP_ROOT', path.join(root, 'backups'));
      vi.stubEnv('SERVERMON_DATABASE_KEY', secret());
      vi.stubEnv('SERVERMON_DATABASE_BACKUP_KEY', secret());
      expect(mongoose.connection.readyState).toBe(0);
      const { default: connect } = await import('@/lib/db');
      const { mapManagedDatabaseToDTO } = await import('./service');
      const { enqueue, runNext, monitor } = await import('./jobs');
      await connect();
      expect(mongoose.connection.port).toBe(Number(port));
      connected = true;
      const [app, reader, rotated, recovery] = [secret(), secret(), secret(), secret()];
      const { manage, executeFleetOperation, resolveTarget, authorizeNode } =
        await import('./management');
      const { DatabaseGateway } = await import('./gateway');
      const { default: Node } = await import('@/models/Node');
      const { default: User } = await import('@/models/User');
      const nodeId = new mongoose.Types.ObjectId();
      const { hostingApi } = await import('./hosting');
      const { POST: heartbeat } = await import('@/app/api/fleet/nodes/[id]/heartbeat/route');
      const { hashPairingToken } = await import('@/lib/fleet/pairing');
      const token = secret();
      await Node.collection.insertOne({
        _id: nodeId,
        name: 'Test worker',
        slug: 'fleet-01',
        status: 'online',
        lastSeen: new Date(),
        pairingVerifiedAt: new Date(),
        pairingIssuedAt: new Date(),
        pairingTokenHash: await hashPairingToken(token),
        servermon: { installed: true, healthStatus: 'healthy' },
        hostingReport: { phase: 'available' },
        servermonBridge: { modules: { databases: { hostingVersion: 1 } } },
      });
      await User.collection.insertOne({
        _id: new mongoose.Types.ObjectId('0123456789abcdef01234567'),
        role: 'admin',
        isActive: true,
      });
      const peer = nodeId.toString();
      vi.stubEnv('SERVERMON_DB_NODE_ID', peer);
      const certs = issueTunnelCertificates(root, peer);
      const tunnel = new TunnelHub(
        authorizeNode,
        (id) => gateway?.disconnect(id),
        (id) => hubInventory(id, gateway?.list() ?? [])
      );
      const { firewallFixture } = await import('./gatewayFirewall.fixture');
      const { fw, rules } = firewallFixture();
      gateway = new DatabaseGateway('127.0.0.1', root, async () => null, tunnel, undefined, fw);
      const hosting = new ManagedTunnel(tunnel);
      vi.stubGlobal('databaseNetwork', { tunnel, gateway, hosting });
      server = httpsServer(certs.hub);
      new SocketServer(server, { path: '/api/socket' });
      server.on('upgrade', (req, socket, head) => hosting.upgrade(req, socket, head));
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Missing tunnel address');
      const ctx = { params: Promise.resolve({ id: peer }) };
      const action = async (body: unknown) =>
        hostingApi(
          new Request('https://localhost/hosting', { method: 'POST', body: JSON.stringify(body) }),
          ctx
        );
      // Bridge the bundled CLI to the real route handlers over a disposable loopback port.
      const { POST } = await import('@/app/api/cli/v1/resources/[resource]/[action]/route');
      const { GET } = await import('@/app/api/cli/v1/session/route');
      const { createManagedCliToken } = await import('@/lib/cli/token-store');
      const { token: operator } = await createManagedCliToken({
        name: 'cli-worker',
        permissions: ['read', 'write', 'execute'],
        lifetimeDays: 30,
      });
      const { token: read } = await createManagedCliToken({ name: 'cli-read', lifetimeDays: 30 });
      api = httpServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        const url = 'http://localhost' + req.url;
        const request = new Request(url, {
          method: req.method,
          headers: {
            'content-type': 'application/json',
            authorization: req.headers.authorization ?? '',
          },
          body: chunks.length ? Buffer.concat(chunks).toString() : undefined,
        });
        const [resource, action] = url.split('/').slice(-2);
        const response =
          action === 'session'
            ? await GET(request)
            : await POST(request, { params: Promise.resolve({ resource, action }) });
        res.writeHead(response.status, { 'content-type': 'application/json' });
        res.end(await response.text());
      }).listen(0, '127.0.0.1');
      await once(api, 'listening');
      const address = api.address();
      if (!address || typeof address === 'string') throw new Error('Missing CLI address');
      const hub = 'http://127.0.0.1:' + address.port;
      async function cli(args: string[], input?: unknown, credential = operator) {
        const response = run(
          process.execPath,
          [
            'public/cli/servermon-' + CLI_CLIENT_VERSION + '.mjs',
            '--format',
            'json',
            ...args,
            ...(input ? ['--input', '-'] : []),
          ],
          {
            env: {
              NODE_ENV: 'test',
              PATH: process.env.PATH,
              SERVERMON_SERVER: hub,
              SERVERMON_TOKEN: credential,
            },
            timeout: 30000,
          }
        );
        response.child.stdin?.end(JSON.stringify(input));
        const { stdout, stderr } = await response;
        checkSecret([stdout, stderr]);
        expect(stdout.includes(credential)).toBe(false);
        return JSON.parse(stdout).data;
      }
      expect(await cli(['list', 'databases'], undefined, read)).toEqual([]);
      const enable = ['run', 'fleet.nodes', 'enable-database-hosting', 'fleet-01', '--yes'];
      await expect(cli(enable, undefined, read)).rejects.toThrow('INSUFFICIENT_SCOPE');
      const { generation } = await cli(enable);
      vi.stubEnv('SERVERMON_DATABASE_ACCESS', '{}');
      expect((await hostingApi(new Request('https://localhost/hosting'), ctx)).status).toBe(403);
      vi.stubEnv('SERVERMON_DATABASE_ACCESS', undefined);
      expect(generation).toBeTruthy();
      expect((await action({ action: 'enable', generation: null })).status).toBe(409);
      const beat = async (report: unknown) => {
        const res = await heartbeat(
          new NextRequest('https://localhost/heartbeat', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token },
            body: JSON.stringify({
              nodeId: peer,
              bootId: 'job-worker',
              bootAt: new Date(),
              agentVersion: '1',
              metrics: { cpuLoad: 0 },
              tunnel: { status: 'connected' },
              hostingReport: report,
            }),
          }),
          ctx
        );
        expect(res.status).toBe(200);
        return (await res.json()).databaseHosting;
      };
      expect(await beat({ phase: 'available' })).toEqual({ generation, enabled: true });
      const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const key = pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
      const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
      const { grant } = await beat({ phase: 'issuing', generation, publicKey });
      expect(grant).toBeDefined();
      expect(
        await beat({ phase: 'configured', generation, publicKey, serial: grant.serial })
      ).toBeUndefined();
      expect(
        await beat({ phase: 'issuing', generation, publicKey: 'A'.repeat(120) })
      ).toBeUndefined();
      expect(
        (await (await hostingApi(new Request('https://localhost/hosting'), ctx)).json()).phase
      ).toBe('identity');
      await beat({ phase: 'configured', generation, publicKey, serial: grant.serial });
      disconnect = connectManaged(
        peer,
        {
          ...grant,
          key,
          url: 'wss://localhost:' + addr.port + '/api/fleet/public/database-tunnel',
        },
        executeFleetOperation,
        resolveTarget,
        certs.hub.ca
      );
      await vi.waitFor(() => expect(tunnel.nodes()).toEqual([peer]), { timeout: 5000 });
      const summary = await (
        await hostingApi(new Request('https://localhost/hosting'), ctx)
      ).json();
      expect(summary.phase).toBe('ready');
      expect(JSON.stringify(summary)).not.toContain(grant.ticket);
      async function request(
        mode: 'action' | 'create' | 'detail' | 'list' | 'port',
        body?: unknown,
        id?: string,
        key?: string,
        status = 200
      ) {
        const response = await manage(
          new Request('http://localhost/api/modules/databases?nodeId=' + peer, {
            method: body ? 'POST' : 'GET',
            headers: key ? { 'Idempotency-Key': key } : {},
            body: JSON.stringify(body),
          }),
          mode,
          id
        );
        const data = await response.json();
        checkSecret(data);
        expect(response.status, data.error).toBe(status);
        return data;
      }
      const target = ['--node', 'fleet-01'];
      expect((await request('list')).defaultDataRoot).toBe(path.join(root, 'databases'));
      await expect(
        cli(
          [
            'create',
            'databases',
            '--name',
            'invalid',
            '--engine',
            'postgres',
            '--data-root',
            path.join(root, 'missing'),
            ...target,
          ],
          { password: app }
        )
      ).rejects.toThrow('existing, writable');
      expect(await request('port', { port: Number(port) })).toMatchObject({ available: false });
      const suggestion = await request('port', {});
      expect(suggestion).toMatchObject({
        available: true,
        defaultDataRoot: path.join(root, 'databases'),
      });
      const suggestedPort = suggestion.port;
      expect(await request('port', { port: suggestedPort })).toMatchObject({
        port: suggestedPort,
        available: true,
      });
      await Node.collection.updateOne(
        { _id: nodeId },
        { $set: { proxyRules: [{ localPort: suggestedPort }] } }
      );
      expect(await request('port', { port: suggestedPort })).toMatchObject({
        port: suggestedPort,
        available: false,
      });
      await Node.collection.updateOne({ _id: nodeId }, { $set: { proxyRules: [] } });
      // One create call must carry policy only to the hub, then publish after
      // the worker has actually deployed and backed up the remote instance.
      const { runDatabaseSetups } = await import('./management');
      const setupPort = await freePort();
      const hostPort = await freePort();
      const createPublic = [
        'create',
        'databases',
        '--engine',
        'postgres',
        '--name',
        'setup-check',
        '--port',
        String(hostPort),
        '--publish',
        '--manage-firewall',
        '--hostname',
        'orders.example.com',
        '--hub-port',
        String(setupPort),
        '--allow',
        '127.0.0.1/32',
        '--tls-mode',
        'private',
        '--yes',
        ...target,
      ];
      const { token: writer } = await createManagedCliToken({
        name: 'write-only',
        permissions: ['read', 'write'],
        lifetimeDays: 30,
      });
      await expect(cli(createPublic, { password: app }, writer)).rejects.toThrow(
        'INSUFFICIENT_SCOPE'
      );
      const cancelled = await cli(
        createPublic.map((arg) => (arg === 'setup-check' ? 'cancel-check' : arg)),
        { password: app }
      );
      await cli(['run', 'databases', 'cancel-setup', cancelled.id, ...target, '--yes']);
      await runDatabaseSetups();
      const draft = await cli(['get', 'databases', cancelled.id, ...target]);
      expect(draft.setup).toBeUndefined();
      expect(draft.status).toBe('draft');
      expect(rules.size).toBe(0);
      await ManagedDatabase.deleteOne({ _id: cancelled.id, status: 'draft' });
      const created = await cli(createPublic, { password: app });
      expect(created.setup).toEqual({ stage: 'deploy' });
      const readSetup = async () => await cli(['get', 'databases', created.id, ...target]);
      await runDatabaseSetups();
      expect((await readSetup()).operation.action).toBe('deploy');
      await runDatabaseSetups();
      expect(await runNext()).toBe(true);
      await runDatabaseSetups();
      expect((await readSetup()).setup).toMatchObject({ stage: 'backup' });
      expect(gateway.list()).toHaveLength(0);
      expect(await runNext()).toBe(true);
      await runDatabaseSetups();
      const finished = await readSetup();
      expect(finished.setup).toBeUndefined();
      expect(finished.backups).toHaveLength(1);
      expect([...rules.values()]).toEqual([
        [
          'allow',
          'from',
          '127.0.0.1/32',
          'to',
          '127.0.0.1',
          'port',
          String(setupPort),
          'proto',
          'tcp',
          'comment',
          expect.stringMatching(/^servermon-db-/),
        ],
      ]);
      expect(finished.endpoint).toMatchObject({
        firewall: 'managed',
        status: 'listening',
        port: setupPort,
        cidrs: ['127.0.0.1/32'],
      });
      await cli(['run', 'databases', 'revoke', created.id, ...target, '--yes']);
      expect(rules.size).toBe(0);
      for (const cmd of [
        { action: 'retire' as const },
        { action: 'purge' as const, confirm: 'setup-check' },
      ]) {
        await enqueue(
          await ManagedDatabase.findById(created.id).orFail(),
          cmd,
          '0123456789abcdef01234567'
        );
        expect(await runNext()).toBe(true);
      }
      await Node.collection.updateOne({ _id: nodeId }, { $set: { lastSeen: new Date() } });
      const dto = await cli(
        [
          'create',
          'databases',
          '--name',
          'primary',
          '--engine',
          'postgres',
          '--version',
          '17',
          '--data-root',
          storage + '/',
          '--memory',
          '1024',
          '--cpus',
          '1',
          '--port',
          String(suggestedPort),
          '--username',
          'demo',
          '--database',
          'orders',
          ...target,
        ],
        { password: app }
      );
      expect(dto.nodeId).toBe(peer);
      expect(await request('port', { port: suggestedPort })).toMatchObject({
        port: suggestedPort,
        available: false,
      });
      expect(dto.dataPath).toBe(path.join(storage, dto.id, 'data'));
      expect(await cli(['list', 'databases', ...target], undefined, read)).toMatchObject([
        { id: dto.id },
      ]);
      expect(await cli(['list', 'databases'], undefined, read)).toMatchObject([
        { id: dto.id, managedBy: { available: true }, dataPath: dto.dataPath },
      ]);
      expect(dto).not.toHaveProperty('managedBy');
      await expect(cli(['run', 'databases', 'deploy', dto.id, '--yes'])).rejects.toThrow(
        'RECORD_NOT_FOUND'
      );
      await expect(cli(['run', 'databases', 'revoke', dto.id, '--yes'])).rejects.toThrow(
        'INSUFFICIENT_SCOPE'
      );
      expect((await request('list')).databases).toMatchObject([{ id: dto.id, status: 'draft' }]);
      const source = () => ManagedDatabase.findById(dto.id).orFail();
      function checkSecret(data: unknown) {
        for (const value of [app, reader, rotated, recovery])
          expect(JSON.stringify(data).includes(value)).toBe(false);
      }
      checkSecret(dto);
      async function job(
        cmd: Parameters<typeof enqueue>[1],
        state = 'succeeded',
        beforeRun?: () => Promise<void>
      ) {
        const id = randomUUID();
        const names: Record<string, string> = {
          rotate: 'rotate-password',
          reader: 'set-reader',
          dropReader: 'drop-reader',
          renew: 'renew-certificate',
          check: 'health',
        };
        const { action, ...body } = cmd;
        const payload =
          action === 'renew'
            ? { hostname: cmd.host }
            : action === 'purge'
              ? { confirmName: cmd.confirm }
              : body;
        expect(
          await cli(
            [
              'run',
              'databases',
              names[action] ?? action,
              'primary',
              ...target,
              '--yes',
              '--idempotency-key',
              id,
            ],
            payload
          )
        ).toMatchObject({ id: dto.id, operationId: id });
        const pending = await source();
        checkSecret(pending);
        checkSecret(mapManagedDatabaseToDTO(pending));
        const cliActor = pending.operation!.actor;
        expect(cliActor).not.toBe('0123456789abcdef01234567');
        await expect(enqueue(pending, cmd, '0123456789abcdef01234567', id)).rejects.toThrow(
          'Idempotency key already used'
        );
        expect(await enqueue(pending, cmd, cliActor, id)).toEqual({
          operationId: id,
        });
        await expect(
          enqueue(pending, { action: 'check' }, '0123456789abcdef01234567')
        ).rejects.toThrow();
        await beforeRun?.();
        expect(await runNext()).toBe(true);
        if (cmd.action === 'purge' && state === 'succeeded') {
          expect(await ManagedDatabase.exists({ _id: dto.id })).toBeNull();
          return;
        }
        const complete = await source();
        expect(complete.operation?.state, complete.operation?.stage).toBe(state);
        expect(complete.operation?.payload).toBeUndefined();
        checkSecret(complete);
        checkSecret(mapManagedDatabaseToDTO(complete));
      }
      await job({ action: 'deploy' });
      const primary = await source();
      expect(primary.observed?.healthy).toBe(true);
      const waiting = cli(['run', 'databases', 'health', dto.id, ...target, '--wait', '--yes']);
      await Promise.all([
        waiting.then((result) => expect(result.operation.state).toBe('succeeded')),
        (async () => {
          await vi.waitFor(async () => expect((await source()).operation?.state).toBe('queued'), {
            timeout: 5000,
          });
          await runNext();
        })(),
      ]);
      const original = engineInput(primary);
      await probeEngine(original);
      checkSecret(await docker('inspect', original.containerName));
      await pg(original, 'CREATE TABLE sample (id INT); INSERT INTO sample VALUES(1024);');
      await job({ action: 'reader', password: reader });
      const readOnly = { ...original, username: 'servermon_reader', password: reader };
      expect(await pg(readOnly, 'SELECT id FROM sample;')).toBe('1024');
      await expect(pg(readOnly, 'INSERT INTO sample VALUES(3);')).rejects.toThrow();
      await job({ action: 'dropReader' });
      await expect(pg(readOnly, 'SELECT id FROM sample;')).rejects.toThrow();
      await job({ action: 'rotate', password: rotated });
      await expect(probeEngine(original)).rejects.toThrow();
      await probeEngine({ ...original, password: rotated });
      await job({ action: 'configure', backupHours: 1 });
      await monitor();
      expect((await source()).operation?.action).toBe('backup');
      await monitor();
      expect((await source()).observed?.healthy).toBe(true);
      expect(await runNext()).toBe(true);
      expect(await request('detail', undefined, dto.id)).toMatchObject({
        database: { id: dto.id, observed: { healthy: true } },
        backups: [{ templateId: 'postgres' }],
        ca: expect.stringContaining('BEGIN CERTIFICATE'),
      });
      expect(await listBackups(dto.id)).toHaveLength(1);
      await job({ action: 'stop' });
      await job({ action: 'retire' }, 'failed');
      await job({ action: 'start' });
      await job({ action: 'renew', host: 'orders.example.com' });
      const renewed = await source();
      expect(renewed.host).toBe('orders.example.com');
      expect(renewed.containerId).not.toBe(primary.containerId);
      expect(await pg(engineInput(renewed), 'SELECT id FROM sample;')).toBe('1024');
      await job({ action: 'backup' });
      expect(await cli(['list', 'databases.backups', '--database', 'primary', ...target])).toEqual(
        await listBackups(dto.id)
      );
      const { POST: preview } =
        await import('@/app/api/modules/databases/[id]/explore/preview/route');
      const browse = (nodeId: string, body: unknown) =>
        preview(
          new Request(
            'http://localhost/api/modules/databases/' +
              dto.id +
              '/explore/preview?nodeId=' +
              nodeId,
            { method: 'POST', body: JSON.stringify(body) }
          ),
          { params: Promise.resolve({ id: dto.id }) }
        );
      expect((await browse('hub', {})).status).toBe(409);
      const catalog = await browse(peer, {});
      expect(catalog.status).toBe(200);
      expect(catalog.headers.get('cache-control')).toContain('no-store');
      const table = { namespace: 'public', name: 'sample' };
      expect(await catalog.json()).toMatchObject({ tables: [table] });
      const rows = await browse(peer, { table });
      expect(rows.status).toBe(200);
      expect(JSON.parse((await rows.json()).rows[0])).toMatchObject({ id: 1024 });
      const publicPort = await freePort();
      vi.stubEnv('SERVERMON_DB_PUBLIC_PORTS', String(publicPort));
      const checkPort = ['run', 'databases', 'gateway-port', 'primary', ...target];
      expect(await cli(checkPort)).toMatchObject({ port: publicPort, available: true });
      const published = await cli([
        'run',
        'databases',
        'publish',
        'primary',
        ...target,
        '--hostname',
        renewed.host,
        '--tls-mode',
        'private',
        '--allow',
        '127.0.0.1/32',
        '--yes',
      ]);
      expect(published.endpoint.port).toBe(publicPort);
      expect(await cli([...checkPort, '--port', String(publicPort)])).toMatchObject({
        port: publicPort,
        available: false,
      });
      expect(
        await cli([
          'run',
          'databases',
          'configure-srv',
          'primary',
          ...target,
          '--srv',
          'manual',
          '--yes',
        ])
      ).toMatchObject({ endpoint: { srv: { state: 'verified' } } });
      expect(await cli(['list', 'databases.endpoints'])).toMatchObject([
        { id: dto.id, nodeId: peer },
      ]);
      const caFile = path.join(root, 'cli-ca.pem');
      const inspect = ['get', 'databases', 'primary', ...target, '--ca-file', caFile];
      expect(await cli(inspect)).toMatchObject({
        endpoint: { host: renewed.host, srv: { state: 'verified' } },
        connections: {
          service: { contents: expect.stringContaining('port=' + publicPort) },
          record: { name: '_postgresql._tcp.srv-orders.example.com' },
        },
        ca: expect.stringContaining('BEGIN CERTIFICATE'),
        observed: { healthy: true },
      });
      await expect(cli(inspect)).rejects.toThrow('new, writable file');
      expect(published.endpoint.status).toBe('listening');
      await vi.waitFor(
        async () => {
          const local = await cli(['get', 'databases', 'primary'], undefined, read);
          checkSecret(local);
          expect(local).toMatchObject({
            managedBy: {
              available: true,
              url: 'https://localhost:' + addr.port + '/databases?nodeId=' + peer,
            },
            endpoint: {
              host: renewed.host,
              port: published.endpoint.port,
              srv: { state: 'verified' },
              status: 'listening',
              cidrs: [],
            },
            observed: { healthy: true },
            backups: expect.any(Array),
            dataPath: dto.dataPath,
          });
        },
        { timeout: 15000, interval: 1000 }
      );
      // Verify a separate client can use the exported CA via the actual Hub listener.
      const linux = process.platform === 'linux';
      const client = await docker(
        'run',
        '-d',
        ...(linux ? ['--network=host'] : []),
        '-v',
        caFile + ':/db.crt:ro',
        '--entrypoint=sleep',
        'postgres:17',
        'infinity'
      );
      try {
        const addr = linux
          ? '127.0.0.1'
          : (await docker('exec', client, 'getent', 'ahostsv4', 'host.docker.internal')).split(
              /\s/
            )[0];
        const query = async () => {
          const child = run(
            'docker',
            [
              'exec',
              '-i',
              client,
              'bash',
              '-ec',
              'IFS= read -r PGPASSWORD; export PGPASSWORD PGHOSTADDR="$1" PGSSLROOTCERT=/db.crt PGSSLMODE=verify-full PGCONNECT_TIMEOUT=5; exec psql -XqAtw -v ON_ERROR_STOP=1 -h "$2" -p "$3" -U demo -d orders',
              'psql',
              addr,
              renewed.host,
              String(published.endpoint.port),
            ],
            { timeout: 15000 }
          );
          child.child.stdin?.end(rotated + '\nSELECT id FROM sample;\n');
          return (await child).stdout.trim();
        };
        expect(await query()).toBe('1024');
        await request('action', { action: 'stop' }, dto.id, undefined, 409);
        expect(
          (await cli(['run', 'databases', 'revoke', dto.id, ...target, '--yes'])).revoked
        ).toBe(true);
        await expect(query()).rejects.toThrow(/refused|closed|reset by peer/i);
        const unrestricted = await cli([
          'run',
          'databases',
          'publish',
          'primary',
          ...target,
          '--hostname',
          renewed.host,
          '--tls-mode',
          'private',
          '--allow',
          'all',
          '--yes',
        ]);
        expect(unrestricted.endpoint).toMatchObject({
          port: publicPort,
          allowAll: true,
          cidrs: [],
        });
        expect(await query()).toBe('1024');
        await cli(['run', 'databases', 'revoke', dto.id, ...target, '--yes']);
      } finally {
        await docker('rm', '-fv', client);
      }
      await job({ action: 'retire' });
      const [last] = await listBackups(dto.id);
      expect(last.restoredAt).toBeUndefined();
      const archive = path.join(root, 'backups', dto.id, last.id + '.enc');
      const saved = await readFile(archive);
      await writeFile(archive, Buffer.from('corrupt'));
      await job({ action: 'purge', confirm: dto.name }, 'failed');
      expect((await source()).operation?.stage).toContain('Testing newest backup');
      expect(existsSync(path.join(path.dirname(primary.dataPath), '.purge-drill'))).toBe(false);
      expect(await docker('ps', '-aq', '--filter', 'name=sm-drill-' + dto.id)).toBe('');
      expect((await listBackups(dto.id))[0].restoredAt).toBeUndefined();
      await writeFile(archive, saved);
      expect(existsSync(primary.dataPath)).toBe(true);
      const restore = {
        action: 'restore' as const,
        backupId: last.id,
        name: 'recovered',
        dataRoot: recoveryRoot,
        port: await freePort(),
        password: recovery,
      };
      await job(restore, 'failed', async () => {
        await rename(recoveryRoot, recoveryRoot + '-unmounted');
        await mkdir(recoveryRoot, { mode: 0o700 });
      });
      expect((await source()).operation?.stage).toContain('Restore storage changed');
      expect(await ManagedDatabase.exists({ name: 'recovered' })).toBeNull();
      await job(restore);
      const copy = await ManagedDatabase.findOne({ name: 'recovered' }).orFail();
      expect(copy.dataPath).toBe(path.join(recoveryRoot, copy._id.toString(), 'data'));
      expect(copy.observed?.healthy).toBe(true);
      expect(copy.restoring).toBe(false);
      expect(copy.publicRoute).toBe(false);
      checkSecret(copy);
      expect((await listBackups(dto.id))[0].restoredAt).toBeTruthy();
      await job({ action: 'purge', confirm: dto.name });
      expect(existsSync(path.dirname(primary.dataPath))).toBe(false);
      expect(await readFile(path.join(storage, 'unrelated.txt'), 'utf8')).toBe('preserved');
      await probeEngine({ ...engineInput(copy), password: recovery });
      expect(await pg(engineInput(copy), 'SELECT id FROM sample;')).toBe('1024');
      expect(await runNext()).toBe(false);
      expect(
        (await cli(['run', 'fleet.nodes', 'disable-database-hosting', peer, '--yes'])).enabled
      ).toBe(false);
      await vi.waitFor(() => expect(tunnel.nodes()).toEqual([]));
      expect(await authorizeNode(peer)).toBe(false);
      expect(
        (await beat({ phase: 'configured', generation, publicKey, serial: grant.serial })).enabled
      ).toBe(false);
      await probeEngine(engineInput(copy));
      // A restored deployment can itself be purged without creating a chain of managed copies.
      const copyId = copy._id.toString();
      await enqueue(copy, { action: 'retire' }, '0123456789abcdef01234567');
      expect(await runNext()).toBe(true);
      const retired = await ManagedDatabase.findById(copyId).orFail();
      expect(retired.retiredAt).toBeTruthy();
      await enqueue(
        retired,
        { action: 'purge', confirm: retired.name },
        '0123456789abcdef01234567'
      );
      expect(await runNext()).toBe(true);
      expect((await listBackups(copyId))[0].restoredAt).toBeTruthy();
      expect(await ManagedDatabase.countDocuments()).toBe(0);
      expect(existsSync(path.dirname(copy.dataPath))).toBe(false);
      expect(await docker('ps', '-aq', '--filter', 'name=sm-drill-' + copyId)).toBe('');
    } finally {
      disconnect?.();
      gateway?.shutdown();
      api?.close();
      server?.close();
      vi.unstubAllGlobals();
      try {
        if (connected) {
          for (const db of await ManagedDatabase.find()) {
            const filter = 'label=servermon.database=' + db._id.toString();
            const containers = await docker('ps', '-aq', '--filter', filter);
            if (containers) await docker('rm', '-fv', ...containers.split('\n'));
            const networks = await docker('network', 'ls', '-q', '--filter', filter);
            if (networks) await docker('network', 'rm', ...networks.split('\n'));
          }
        }
      } finally {
        vi.unstubAllEnvs();
        await mongoose.disconnect();
        await docker('rm', '-fv', metadata);
        await rm(root, { recursive: true, force: true });
      }
    }
  },
  300000
);
