// @vitest-environment node
import { promises as dns, lookup } from 'node:dns';
import { mongo } from 'mongoose';
import { endpointConnections, postgresProfile } from '@/modules/databases/connections';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { issueTunnelCertificates } from './tunnelTestFixtures';
import { mkdir, mkdtemp, realpath, rm, readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { caPath, prepareEngine, probeEngine, type EngineInput } from './engine';
import { getDatabaseTemplates } from './templates';
import { DatabaseGateway } from './gateway';
import { startNode, TunnelHub } from './gatewayTunnel';

// Keep the listener private and exercise the gateway's real DNS policy using
// deterministic answers for the reserved test hostname.
vi.mock('node:dns/promises', () => ({
  resolveSrv: (name: string) => dns.resolveSrv(name),
  resolveTxt: (name: string) => dns.resolveTxt(name),
  resolve4: async (host: string) => (host === 'orders.example.test' ? ['127.0.0.1'] : []),
  resolve6: async () => [],
}));

const run = promisify(execFile);
const bind = '127.0.0.1';
const random = (bytes = 24) => randomBytes(bytes).toString('hex');
async function docker(...args: string[]) {
  return (await run('docker', args, { timeout: 60000 })).stdout.trim();
}

function portOf(server: Server) {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing gateway port');
  return address.port;
}

async function freePort() {
  const server = createServer().listen(0, bind);
  await once(server, 'listening');
  const port = portOf(server);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

it
  .skipIf(process.env.DATABASE_GATEWAY_DOCKER !== '1')
  .each(getDatabaseTemplates().flatMap((t) => t.versions.map((version) => ({ ...t, version }))))(
  'forwards $id:$version with identity verification over outbound mTLS and revokes access',
  async (template) => {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'sm-gateway-')));
    const nodeId = random(12),
      id = random(12);
    const db: EngineInput = {
      templateId: template.id,
      version: template.version,
      image: template.image + ':' + template.version,
      containerName: 'gateway-db-' + id,
      host: 'orders.example.test',
      username: 'orders_app',
      databaseName: 'orders',
      password: random(),
      adminPassword: random(),
      dataPath: path.join(root, 'instance', 'data'),
      sslMode: 'require',
      fresh: true,
    };
    const tunnel: TunnelHub = new TunnelHub(
      async (peer) => peer === nodeId,
      (peer) => gateway.disconnect(peer)
    );
    const certs = issueTunnelCertificates(root, nodeId);
    const endpointKey = certs.endpoint();
    const load = async () => ({
      cert: endpointKey.cert.toString(),
      key: endpointKey.key.toString(),
    });
    const gateway = new DatabaseGateway(bind, root, async () => null, tunnel, load);
    const containers: string[] = [];
    let server: Server | undefined;
    let stop: (() => void) | undefined;
    try {
      await mkdir(db.dataPath, { recursive: true });
      const args = await prepareEngine(db);
      db.containerId = await docker(
        'run',
        '-d',
        '--name',
        db.containerName,
        '--hostname',
        db.containerName,
        '-p',
        '127.0.0.1::' + template.internalPort,
        '-v',
        db.dataPath + ':' + template.dataMountPath,
        ...args.beforeImage,
        db.image,
        ...args.afterImage
      );
      containers.push(db.containerId);
      const backendPort = Number(
        (await docker('port', db.containerId, template.internalPort + '/tcp')).split(':').pop()
      );
      expect(backendPort).toBeGreaterThan(0);
      db.port = backendPort;
      await vi.waitFor(() => probeEngine(db), { timeout: 45000, interval: 500 });

      server = tunnel.listen(bind, 0, certs.hub);
      await once(server, 'listening');
      stop = startNode(
        nodeId,
        'localhost',
        portOf(server),
        certs.node,
        async () => null,
        async (target) => {
          if (target !== id) return null;
          await probeEngine(db);
          return {
            port: backendPort,
            host: db.host,
            engine: template.id,
            ca: await readFile(caPath(db), 'utf8'),
          };
        }
      );
      await vi.waitFor(() => expect(tunnel.nodes()).toEqual([nodeId]), { timeout: 5000 });
      const port = await freePort();
      expect(port).not.toBe(backendPort);
      const endpoint = { id, nodeId, host: db.host, port, cidrs: [bind + '/32'] };

      const publish = async () => {
        vi.stubEnv('SERVERMON_DB_PUBLIC_PORTS', portOf(server!) + ',' + port);
        expect(await gateway.checkPort(template.id)).toEqual({ port, available: true });
        const published = await gateway.publish({
          ...endpoint,
          port: undefined,
          allowAll: true,
          cidrs: [],
          engine: template.id,
          tlsMode: 'letsencrypt',
        });
        expect(published).toMatchObject({
          status: 'listening',
          tlsMode: 'letsencrypt',
          port,
          allowAll: true,
          cidrs: [],
        });
        expect(await gateway.checkPort(template.id, port)).toEqual({ port, available: false });
        expect(JSON.stringify(published)).not.toContain('PRIVATE KEY');
        expect(await readFile(path.join(root, '.gateway.json'), 'utf8')).not.toContain(
          'PRIVATE KEY'
        );
      };

      // Use a separate client container. PGHOSTADDR controls routing while libpq
      // checks the database DNS name in PGHOST against its own trust anchor.
      const linux = process.platform === 'linux';
      const client = await docker(
        'run',
        '-d',
        ...(linux ? ['--network=host'] : []),
        '-v',
        caPath(db) + ':/db.crt:ro',
        '-v',
        path.join(root, 'tunnel.crt') + ':/tunnel.crt:ro',
        '--entrypoint=sleep',
        db.image,
        'infinity'
      );
      containers.push(client);
      const hostaddr = linux
        ? bind
        : (await docker('exec', client, 'getent', 'ahostsv4', 'host.docker.internal')).split(
            /\s/
          )[0];
      if (template.id !== 'postgres') {
        // Only the disposable client's hosts file changes. Both names route to
        // the same hub so a mismatched identity must fail even on a trusted CA.
        await docker(
          'exec',
          '-u',
          '0',
          client,
          'bash',
          '-ec',
          'echo "$1 orders.example.test wrong.example.test" >> /etc/hosts',
          'client',
          hostaddr
        );
        function connect(host = db.host, ca = '/db.crt', password = db.password, tls = true) {
          const cmd =
            template.id === 'mysql'
              ? [
                  'bash',
                  '-ec',
                  'IFS= read -r MYSQL_PWD; export MYSQL_PWD; exec mysql "$@"',
                  'client',
                  '--connect-timeout=5',
                  '--protocol=TCP',
                  '--batch',
                  '--skip-column-names',
                  '-h',
                  host,
                  '-P',
                  String(port),
                  '-u',
                  'orders_app',
                  ...(tls
                    ? ['--ssl-mode=VERIFY_IDENTITY', '--ssl-ca=' + ca]
                    : ['--ssl-mode=DISABLED']),
                  '-e',
                  'SELECT DATABASE(), CURRENT_USER();',
                  'orders',
                ]
              : [
                  'mongosh',
                  '--quiet',
                  '--norc',
                  'mongodb://' +
                    host +
                    ':' +
                    port +
                    '/admin?directConnection=true&serverSelectionTimeoutMS=4000',
                  ...(tls ? ['--tls', '--tlsCAFile', ca] : []),
                  '--eval',
                  "if(!db.auth('orders_app',require('fs').readFileSync(0,'utf8').trim()).ok) quit(1); print(db.getSiblingDB('orders').getName(), db.runCommand({connectionStatus:1}).authInfo.authenticatedUsers[0].user)",
                ];
          const child = run('docker', ['exec', '-i', client, ...cmd], { timeout: 15000 });
          child.child.stdin?.end(password + '\n');
          return child.then(({ stdout }) => stdout.trim());
        }
        await gateway.reserve({ ...endpoint, cidrs: ['192.0.2.0/24'] });
        await expect(connect()).rejects.toThrow();
        await gateway.revoke(nodeId, id);
        expect((await gateway.reserve(endpoint)).status).toBe('listening');
        if (template.id === 'mongo') {
          // Supply only DNS answers. The stock driver performs SRV discovery,
          // certificate verification and login against the real tunnel.
          const records = vi.spyOn(dns, 'resolveSrv').mockImplementation(async (name) => {
            expect(name).toBe('_mongodb._tcp.srv-orders.example.test');
            return [{ name: db.host, port, priority: 0, weight: 0 }];
          });
          const txt = vi
            .spyOn(dns, 'resolveTxt')
            .mockRejectedValue(Object.assign(new Error('No TXT'), { code: 'ENODATA' }));
          try {
            const route = await gateway.configureSrv(nodeId, id, 'mongo', 'manual');
            const { srvUri } = endpointConnections(db, route);
            expect(srvUri).toMatch(/^mongodb\+srv:/);
            const driver = new mongo.MongoClient(srvUri!, {
              auth: { username: db.username, password: db.password },
              tlsCAFile: caPath(db),
              lookup: (_name, opts, cb) => lookup(bind, opts, cb),
              serverSelectionTimeoutMS: 10000,
            });
            try {
              await driver.connect();
              expect(
                (await driver.db().command({ connectionStatus: 1 })).authInfo.authenticatedUsers[0]
                  .user
              ).toBe(db.username);
              expect(records.mock.calls.length).toBeGreaterThan(1);
            } finally {
              await driver.close();
            }
          } finally {
            records.mockRestore();
            txt.mockRestore();
          }
        }
        await expect(connect()).resolves.toMatch(/orders\s+orders_app/);
        await expect(connect('wrong.example.test')).rejects.toThrow();
        await expect(connect(db.host, '/tunnel.crt')).rejects.toThrow();
        await expect(connect(db.host, '/db.crt', random())).rejects.toThrow();
        await expect(connect(db.host, '/db.crt', db.password, false)).rejects.toThrow();
        await gateway.revoke(nodeId, id);
        await expect(connect()).rejects.toThrow();
        await publish();
        await expect(connect(db.host, '/tunnel.crt')).resolves.toMatch(/orders\s+orders_app/);
        await expect(connect(db.host, '/tunnel.crt', random())).rejects.toThrow();
        await expect(connect('wrong.example.test', '/tunnel.crt')).rejects.toThrow();
        await expect(connect()).rejects.toThrow();
        await expect(connect(db.host, '/tunnel.crt', db.password, false)).rejects.toThrow();
        await gateway.revoke(nodeId, id);
        await expect(connect(db.host, '/tunnel.crt')).rejects.toThrow();
        expect(await gateway.checkPort(template.id, port)).toEqual({ port, available: true });
        await probeEngine(db);
        return;
      }
      function query(
        options: {
          host?: string;
          ca?: string;
          password?: string;
          mode?: string;
          keepOpen?: boolean;
          publicTls?: boolean;
        } = {}
      ) {
        const child = run(
          'docker',
          [
            'exec',
            '-i',
            client,
            'bash',
            '-ec',
            (options.publicTls
              ? 'export SSL_CERT_FILE=/tunnel.crt PGCHANNELBINDING=disable; '
              : '') +
              'IFS= read -r PGPASSWORD; export PGPASSWORD PGHOSTADDR="$1" PGSSLROOTCERT="$2" PGSSLMODE="$3" PGCONNECT_TIMEOUT=5; exec psql -XqAtw -v ON_ERROR_STOP=1 -h "$4" -p "$5" -U orders_app -d orders',
            'psql',
            hostaddr,
            options.ca ?? '/db.crt',
            options.mode ?? 'verify-full',
            options.host ?? db.host,
            String(port),
          ],
          { timeout: 15000 }
        );
        child.child.stdin?.write(
          (options.password ?? db.password) +
            '\nSELECT current_database(), current_user, ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid();\n'
        );
        if (!options.keepOpen) child.child.stdin?.end();
        return child;
      }

      await gateway.reserve({ ...endpoint, cidrs: ['192.0.2.0/24'] });
      await expect(query()).rejects.toThrow();
      await gateway.revoke(nodeId, id);
      expect((await gateway.reserve(endpoint)).status).toBe('listening');
      const profile = postgresProfile(db, endpoint);
      const service = run(
        'docker',
        [
          'exec',
          '-i',
          client,
          'bash',
          '-ec',
          'cd /tmp; cp /db.crt ca.crt; echo "$1" >pg_service.conf; IFS= read -r PGPASSWORD; export PGPASSWORD PGHOSTADDR="$2" PGSERVICEFILE=./pg_service.conf; exec psql -XqAtw service=servermon -c "select current_database(),current_user,ssl from pg_stat_ssl where pid=pg_backend_pid()"',
          'psql',
          profile.contents,
          hostaddr,
        ],
        { timeout: 15000 }
      );
      service.child.stdin?.end(db.password + '\n');
      expect((await service).stdout.trim()).toBe('orders|orders_app|t');
      await expect(query({ host: 'wrong.example.test' })).rejects.toThrow(
        /does not match host name/
      );
      await expect(query({ ca: '/tunnel.crt' })).rejects.toThrow(/certificate verify failed/);
      await expect(query({ mode: 'disable' })).rejects.toThrow(/pg_hba.conf/);
      await expect(query({ password: random() })).rejects.toThrow(/password authentication failed/);
      const session = query({ keepOpen: true });
      const ended = session.then(
        () => 'session remained open',
        (error: { stderr: string; killed: boolean }) =>
          error.killed ? 'client timed out' : error.stderr
      );
      const [result] = await once(session.child.stdout!, 'data', {
        signal: AbortSignal.timeout(10000),
      });
      expect(result.toString().trim()).toBe('orders|orders_app|t');
      expect(gateway.list()[0].connections).toBe(1);
      await gateway.revoke(nodeId, id);
      session.child.stdin?.end('SELECT 1;\n');
      expect(await ended).toMatch(
        /connection .*closed|closed the connection|connection .*lost|SSL SYSCALL error|reset by peer/i
      );
      expect(gateway.list()).toEqual([]);
      await expect(query()).rejects.toThrow(
        /Connection refused|closed the connection|reset by peer/
      );
      expect(tunnel.nodes()).toEqual([nodeId]);
      await publish();
      const publicTls = {
        ca: Number(template.version) >= 16 ? 'system' : '/tunnel.crt',
        publicTls: true,
      };
      expect((await query(publicTls)).stdout.trim()).toBe('orders|orders_app|t');
      await expect(query({ ...publicTls, password: random() })).rejects.toThrow();
      await expect(query({ ...publicTls, host: 'wrong.example.test' })).rejects.toThrow();
      await expect(query({ mode: 'disable' })).rejects.toThrow();
      await expect(query()).rejects.toThrow();
      await gateway.revoke(nodeId, id);
      await expect(query(publicTls)).rejects.toThrow();
      expect(await gateway.checkPort(template.id, port)).toEqual({ port, available: true });
      await probeEngine(db);
    } finally {
      vi.unstubAllEnvs();
      stop?.();
      gateway.shutdown();
      server?.close();
      try {
        if (containers.length) await docker('rm', '-fv', ...containers);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  },
  150000
);
