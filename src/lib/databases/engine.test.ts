// @vitest-environment node
import { randomBytes, X509Certificate } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { createServer } from 'node:tls';
import { once } from 'node:events';
import { verifyListener } from './engineTls';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { type EngineInput, prepareEngine, caPath, readCa, tlsStatus } from './engine';

let root: string;
let input: EngineInput;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'sm-database-test-'));
  input = {
    templateId: 'postgres',
    version: '17',
    image: 'postgres:17',
    databaseName: 'order_db',
    username: 'orders',
    password: "example'\\$password",
    adminPassword: randomBytes(24).toString('hex'),
    containerName: 'sm-db-orders',
    host: 'orders.example.com',
    dataPath: path.join(root, 'data'),
    sslMode: 'require',
    fresh: true,
  };
  await mkdir(input.dataPath);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it.each(['postgres', 'mysql', 'mongo'] as const)(
  'prepares strict native %s TLS with isolated keys and bootstrap files',
  async (templateId) => {
    const args = await prepareEngine({ ...input, templateId });
    const raw = JSON.stringify(args);
    expect(raw).not.toContain(input.adminPassword);
    expect(raw).not.toContain("example'");
    expect(args.beforeImage).not.toContainEqual(expect.stringContaining('ca.key'));
    expect(args.beforeImage).not.toContainEqual(
      expect.stringContaining(path.dirname(caPath(input)) + ':')
    );
    const mount = args.beforeImage.find((a) => a.endsWith(':/run/certificates:ro'))!.split(':')[0];
    expect((await readdir(mount)).sort()).toEqual(['server.crt', 'server.key']);
    expect((await stat(path.join(mount, 'server.key'))).mode & 0o077).toBe(0);
    expect((await stat(path.join(root, 'bootstrap', 'admin'))).mode & 0o077).toBe(0);
    const cert = new X509Certificate(await readFile(path.join(mount, 'server.crt')));
    expect(cert.verify(new X509Certificate(await readCa(input)).publicKey)).toBe(true);
    expect(cert.checkHost(input.containerName)).toBeTruthy();
    expect(cert.checkHost(input.host)).toBeTruthy();
    expect(cert.checkIP('127.0.0.1')).toBeTruthy();
    expect(cert.checkIP('::1')).toBeTruthy();
    if (templateId === 'postgres') {
      const hba = await readFile(path.join(root, 'bootstrap', 'pg_hba.conf'), 'utf8');
      for (const cidr of ['0.0.0.0/0', '::/0']) {
        expect(hba).toContain('hostnossl all all ' + cidr + ' reject');
        expect(hba).toContain('hostssl "order_db" all ' + cidr + ' scram-sha-256');
      }
    } else if (templateId === 'mysql')
      expect(args.afterImage).toContain('--require-secure-transport=ON');
    else
      expect(args.afterImage).toEqual(
        expect.arrayContaining(['--auth', 'requireTLS', '--tlsAllowConnectionsWithoutCertificates'])
      );
  },
  30000
);

it('reissues on hostname change, supports rollback and refuses lost CA material', async () => {
  const { beforeImage } = await prepareEngine(input);
  const ca = await readCa(input);
  const next = { ...input, host: 'new.example.com', fresh: false };
  expect((await tlsStatus(next)).renew).toBe(true);
  const replacement = await prepareEngine(next);
  expect((await tlsStatus(next)).renew).toBe(false);
  expect(await readCa(next)).toBe(ca);
  expect(replacement.beforeImage).not.toEqual(beforeImage);
  expect(replacement.afterImage.join(' ')).not.toContain('POSTGRES_PASSWORD');
  await replacement.rollbackTls();
  expect((await tlsStatus(next)).renew).toBe(true);
  expect((await tlsStatus(input)).renew).toBe(false);
  await rm(path.dirname(caPath(input)), { recursive: true });
  await expect(prepareEngine(input)).rejects.toThrow('authority is missing');
}, 30000);

it('refuses unsafe names and unexpected nonempty storage', async () => {
  for (const change of [
    { username: 'root' },
    { username: 'servermon_reader' },
    { databaseName: 'admin' },
    { host: 'a.example\n[extensions]' },
    { host: '*' },
  ])
    await expect(prepareEngine({ ...input, ...change })).rejects.toThrow();
  await writeFile(path.join(input.dataPath, 'sentinel'), 'existing');
  await expect(prepareEngine({ ...input, sslMode: 'disable' })).rejects.toThrow('non-empty');
});

it('rejects an unrelated CA even if the listener fingerprint is correct', async () => {
  const mongo: EngineInput = { ...input, templateId: 'mongo' };
  const { beforeImage } = await prepareEngine(mongo);
  const directory = beforeImage.find((m) => m.endsWith(':/run/certificates:ro'))!.split(':')[0];
  const server = createServer({
    key: await readFile(path.join(directory, 'server.key')),
    cert: await readFile(path.join(directory, 'server.crt')),
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test listener address');
    mongo.port = address.port;
    await verifyListener(mongo);
    const other = { ...mongo, dataPath: path.join(root, 'other', 'data') };
    await mkdir(other.dataPath, { recursive: true });
    await prepareEngine(other);
    await writeFile(caPath(mongo), await readCa(other));
    await expect(verifyListener(mongo)).rejects.toThrow('TLS identity');
    expect((await tlsStatus(mongo)).renew).toBe(true);
  } finally {
    server.close();
  }
}, 30000);
