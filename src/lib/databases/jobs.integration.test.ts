// @vitest-environment node
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import { expect, it, vi } from 'vitest';
import { listBackups } from './backup';
import { once } from 'node:events';
import { issueTunnelCertificates } from './tunnelTestFixtures';
import { TunnelHub, startNode } from './gatewayTunnel';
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
    let server: ReturnType<TunnelHub['listen']> | undefined;
    let gateway: import('./gateway').DatabaseGateway | undefined;
    try {
      const port = (await docker('port', metadata, '27017/tcp')).split(':').at(-1);
      vi.stubEnv('MONGO_URI', 'mongodb://127.0.0.1:' + port + '/jobs');
      vi.stubEnv('SERVERMON_DATABASES_ROOT', path.join(root, 'databases'));
      vi.stubEnv('SERVERMON_DATABASE_BACKUP_ROOT', root);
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
      await Node.collection.insertOne({
        _id: nodeId,
        name: 'Test worker',
        status: 'online',
        lastSeen: new Date(),
        pairingVerifiedAt: new Date(),
      });
      await User.collection.insertOne({
        _id: new mongoose.Types.ObjectId('0123456789abcdef01234567'),
        role: 'admin',
        isActive: true,
      });
      const peer = nodeId.toString();
      vi.stubEnv('SERVERMON_DB_NODE_ID', peer);
      const certs = issueTunnelCertificates(root, peer);
      const tunnel = new TunnelHub(authorizeNode, (id) => gateway?.disconnect(id));
      gateway = new DatabaseGateway('127.0.0.1', root, async () => null, tunnel);
      vi.stubGlobal('databaseNetwork', { tunnel, gateway });
      server = tunnel.listen('127.0.0.1', 0, certs.hub);
      await once(server, 'listening');
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Missing tunnel address');
      disconnect = startNode(
        peer,
        'localhost',
        addr.port,
        certs.node,
        executeFleetOperation,
        resolveTarget
      );
      await vi.waitFor(() => expect(tunnel.nodes()).toEqual([peer]), { timeout: 5000 });
      async function request(
        mode: 'action' | 'create' | 'detail' | 'list',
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
      const { database: dto } = await request(
        'create',
        {
          name: 'primary',
          templateId: 'postgres',
          version: '17',
          port: await freePort(),
          username: 'demo',
          databaseName: 'orders',
          password: app,
          publicRoute: false,
          sslMode: 'require',
        },
        undefined,
        undefined,
        201
      );
      expect((await request('list')).databases).toMatchObject([{ id: dto.id, status: 'draft' }]);
      const source = () => ManagedDatabase.findById(dto.id).orFail();
      function checkSecret(data: unknown) {
        for (const value of [app, reader, rotated, recovery])
          expect(JSON.stringify(data).includes(value)).toBe(false);
      }
      checkSecret(dto);
      async function job(cmd: Parameters<typeof enqueue>[1], state = 'succeeded') {
        const id = randomUUID();
        expect(await request('action', cmd, dto.id, id, 202)).toEqual({ operationId: id });
        const pending = await source();
        checkSecret(pending);
        checkSecret(mapManagedDatabaseToDTO(pending));
        expect(await enqueue(pending, cmd, '0123456789abcdef01234567', id)).toEqual({
          operationId: id,
        });
        await expect(
          enqueue(pending, { action: 'check' }, '0123456789abcdef01234567')
        ).rejects.toThrow();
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
      const published = await request(
        'action',
        { action: 'publish', host: renewed.host, port: await freePort(), cidrs: ['127.0.0.1/32'] },
        dto.id
      );
      expect(published.endpoint.status).toBe('listening');
      await request('action', { action: 'stop' }, dto.id, undefined, 409);
      await request('action', { action: 'revoke' }, dto.id);
      await job({ action: 'retire' });
      const [last] = await listBackups(dto.id);
      expect(last.restoredAt).toBeUndefined();
      await job({ action: 'purge', confirm: dto.name }, 'failed');
      expect(existsSync(primary.dataPath)).toBe(true);
      await job({
        action: 'restore',
        backupId: last.id,
        name: 'recovered',
        port: await freePort(),
        password: recovery,
      });
      const copy = await ManagedDatabase.findOne({ name: 'recovered' }).orFail();
      expect(copy.dataPath).not.toBe(primary.dataPath);
      expect(copy.observed?.healthy).toBe(true);
      expect(copy.restoring).toBe(false);
      expect(copy.publicRoute).toBe(false);
      checkSecret(copy);
      expect((await listBackups(dto.id))[0].restoredAt).toBeTruthy();
      await job({ action: 'purge', confirm: dto.name });
      expect(existsSync(primary.dataPath)).toBe(false);
      await probeEngine({ ...engineInput(copy), password: recovery });
      expect(await pg(engineInput(copy), 'SELECT id FROM sample;')).toBe('1024');
      expect(await runNext()).toBe(false);
    } finally {
      disconnect?.();
      gateway?.shutdown();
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
