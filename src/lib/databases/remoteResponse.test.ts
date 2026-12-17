/** @vitest-environment node */
import { randomUUID, X509Certificate } from 'node:crypto';
import { rootCertificates } from 'node:tls';
import { describe, expect, it } from 'vitest';
import { parseRemote } from './remoteResponse';
import { mapManagedDatabaseToDTO } from './service';

const id = '12345678901234567890abcd';
const at = '2026-12-10T09:08:07.000Z';
const database = mapManagedDatabaseToDTO({
  _id: { toString: () => id },
  owner: 'fleet',
  revision: 1,
  name: 'Orders',
  slug: 'orders',
  templateId: 'postgres',
  version: '17',
  image: 'postgres:17',
  host: 'orders.example.org',
  port: 49152,
  internalPort: 5432,
  username: 'orders_app',
  databaseName: 'orders',
  dataPath: '/var/lib/servermon/databases/' + id + '/data',
  publicRoute: false,
  bindAddress: '127.0.0.1',
  sslMode: 'require',
  restartPolicy: 'unless-stopped',
  status: 'running',
  observed: {
    checkedAt: at,
    healthy: true,
    binding: '127.0.0.1:49152',
    cpu: '0.02%',
    memory: '124MiB / 1GiB',
  },
  logs: [],
  audit: [at + ' ' + id + ' created instance'],
});
const backup = {
  id: randomUUID(),
  createdAt: at,
  completedAt: at,
  templateId: 'postgres',
  version: '17',
  databaseName: 'orders',
  tool: 'pg_dump 17.0',
  consistency: 'PostgreSQL transaction snapshot',
  keyId: 'a'.repeat(16),
  sha256: 'b'.repeat(64),
  bytes: 1234,
  retention: 7,
};

describe('database response boundary', () => {
  it('accepts the node DTO and rebuilds login instructions without forwarding supplied commands or secrets', () => {
    const remote = {
      ...database,
      credentials: 'private',
      password: 'private',
      explorer: { proxyPath: 'private' },
      connection: { uri: 'private', cli: 'private', maskedUri: 'private' },
      endpoint: { host: 'private' },
      logs: [...database.logs, 'private'],
      observed: { ...database.observed, password: 'private' },
      operation: {
        id: randomUUID(),
        state: 'failed',
        action: 'rotate',
        stage: 'private',
        actor: id,
        updatedAt: at,
        payload: 'private',
      },
    };
    const result = parseRemote({ kind: 'list' }, { databases: [remote], targets: ['private'] });
    expect(JSON.stringify(result)).not.toContain('private');
    expect(result).toMatchObject({
      databases: [
        {
          id,
          connection: database.connection,
          logs: database.logs,
          operation: { state: 'failed', stage: 'rotate failed' },
        },
      ],
    });
    expect(parseRemote({ kind: 'create' }, { database: remote })).toMatchObject({
      database: { id, connection: database.connection },
    });
  });

  it('rejects unsafe hosts, identifiers, protocols, versions and ambiguous targets', () => {
    for (const fields of [
      { legacy: true },
      { username: 'root' },
      { databaseName: "x'\n" },
      { version: '100' },
      { sslMode: 'disable' },
      { bindAddress: '0.0.0.0' },
      { host: 'outside' },
      { publicRoute: true },
      { observed: { ...database.observed, binding: '127.0.0.1:22' } },
    ]) {
      expect(() =>
        parseRemote({ kind: 'create' }, { database: { ...database, ...fields } })
      ).toThrow('Invalid response');
    }
    expect(() => parseRemote({ kind: 'list' }, { databases: [database, database] })).toThrow();
    expect(() =>
      parseRemote({ kind: 'detail', id: '0'.repeat(24) }, { database, backups: [], ca: null })
    ).toThrow();
  });

  it('rejects mismatched port checks and invalid Fleet suggestions', () => {
    const op = { kind: 'port' } as const;
    const reply = { port: 5432, available: true };
    expect(parseRemote({ ...op, port: 5432 }, { ...reply, secret: 'x' })).toEqual(reply);
    expect(() => parseRemote({ ...op, port: 27017 }, reply)).toThrow('Invalid response');
    for (const fields of [
      { port: 80 },
      { port: 65536 },
      { available: false },
      { available: 'true' },
    ]) {
      expect(() => parseRemote(op, { ...reply, ...fields })).toThrow('Invalid response');
    }
  });

  it('accepts only the requested operation acknowledgement', () => {
    const key = randomUUID();
    expect(parseRemote({ kind: 'job', key }, { operationId: key, secret: 'x' })).toEqual({
      operationId: key,
    });
    expect(() => parseRemote({ kind: 'job', key }, { operationId: randomUUID() })).toThrow();
  });

  it('validates a single CA and binds recovery points to the returned database', () => {
    const ca = rootCertificates
      .map((pem) => new X509Certificate(pem))
      .find((cert) => cert.ca && cert.verify(cert.publicKey))!
      .toString();
    const op = { kind: 'detail', id } as const;
    expect(
      parseRemote(op, { database, backups: [{ ...backup, payload: 'secret' }], ca })
    ).toMatchObject({ ca, backups: [backup] });
    expect(() =>
      parseRemote(op, { database, backups: [{ ...backup, databaseName: 'other' }], ca })
    ).toThrow();
    expect(() => parseRemote(op, { database, backups: [], ca: ca + '\nextra contents' })).toThrow();
    expect(() => parseRemote(op, { database, backups: null, ca: 'not a certificate' })).toThrow();
  });
});
