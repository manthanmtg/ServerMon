// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import net from 'node:net';
import { discoveryFor, syncDns, verifyDiscovery } from './discovery';
import { DatabaseGateway } from './gateway';
import { TunnelHub } from './gatewayTunnel';
import { endpointConnections } from '@/modules/databases/connections';

const { srv, txt } = vi.hoisted(() => ({ srv: vi.fn(), txt: vi.fn() }));
vi.mock('node:dns/promises', () => ({
  resolve4: async () => ['127.0.0.1'],
  resolve6: async () => [],
  resolveSrv: srv,
  resolveTxt: txt,
}));

const host = 'orders.example.test';
const id = 'b'.repeat(24);
const spec = { id, nodeId: 'hub', host, cidrs: ['127.0.0.1/32'] };
const answer = { priority: 0, weight: 0, name: host, port: 15432 };
const db = { templateId: 'mongo', username: 'orders_app', databaseName: 'orders' } as const;
const endpoint = { ...spec, status: 'listening', connections: 0, port: 15432 };
const bind = '127.0.0.1';
beforeEach(() => {
  vi.stubEnv('SERVERMON_DB_CLOUDFLARE_TOKEN', 'test-secret');
  vi.stubEnv('SERVERMON_DB_CLOUDFLARE_ZONE_ID', 'a'.repeat(32));
  vi.stubEnv('SERVERMON_DB_DNS_ZONE', 'example.test');
  srv.mockResolvedValue([answer]);
  txt.mockRejectedValue(Object.assign(new Error(), { code: 'ENODATA' }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
it('requires exactly the expected SRV target and rejects conflicting TXT options', async () => {
  expect(await verifyDiscovery('mongo', endpoint)).toBe('verified');
  expect(srv).toHaveBeenCalledWith('_mongodb._tcp.srv-orders.example.test');
  for (const records of [
    [answer, answer],
    [{ ...answer, name: 'other.example.test' }],
    [{ ...answer, port: 15433 }],
  ]) {
    srv.mockResolvedValueOnce(records);
    expect(await verifyDiscovery('mongo', endpoint)).toBe('conflict');
  }
  txt.mockResolvedValueOnce([['replicaSet=foreign']]);
  expect(await verifyDiscovery('mongo', endpoint)).toBe('conflict');
  srv.mockRejectedValueOnce({ code: 'ENOTFOUND' });
  expect(await verifyDiscovery('mongo', endpoint)).toBe('pending');
  srv.mockRejectedValueOnce({ code: 'ETIMEOUT' });
  expect(await verifyDiscovery('postgres', endpoint)).toBe('unavailable');
  expect(srv).toHaveBeenLastCalledWith('_postgresql._tcp.srv-orders.example.test');
});
it('only advertises verified MongoDB seeds, and uses native PostgreSQL for standard ports', () => {
  const verified = { ...endpoint, srv: { mode: 'manual', state: 'verified' } } as const;
  expect(endpointConnections(db, verified).srvUri).toBe(
    'mongodb+srv://orders_app@srv-orders.example.test/orders?authSource=admin&tls=true&tlsCAFile=ca.crt'
  );
  expect(endpointConnections(db, { ...verified, status: 'offline' }).srvUri).toBeUndefined();
  expect(
    endpointConnections(db, { ...endpoint, srv: { mode: 'manual', state: 'pending' } }).srvUri
  ).toBeUndefined();
  const pg = endpointConnections({ ...db, templateId: 'postgres' }, { ...verified, port: 5432 });
  expect(pg.directUri).toBe(
    'postgresql://orders_app@orders.example.test/orders?sslmode=verify-full&sslrootcert=ca.crt'
  );
  expect(pg.srvUri).toBeUndefined();
  expect(pg.service?.contents).toContain('sslmode=verify-full');
  expect(endpointConnections(db, { ...endpoint, port: 27017 }).directUri).not.toContain(':27017');
});
it('uses public trust for verified SRV, direct URIs and PostgreSQL service profiles', () => {
  const route = {
    ...endpoint,
    tlsMode: 'letsencrypt',
    srv: { mode: 'manual', state: 'verified' },
  } as const;
  const mongo = endpointConnections(db, route);
  expect(mongo.srvUri).toBe(
    'mongodb+srv://orders_app@srv-orders.example.test/orders?authSource=admin&tls=true'
  );
  expect(mongo.directUri).toContain('authSource=admin&tls=true');
  expect(mongo.directUri).not.toContain('tlsCAFile');
  const pg = endpointConnections({ ...db, templateId: 'postgres' }, route);
  expect(pg.directUri).toContain('sslmode=verify-full&sslrootcert=system&channel_binding=disable');
  expect(pg.service?.contents).toContain('sslrootcert=system');
  const mysql = endpointConnections({ ...db, templateId: 'mysql' }, route);
  expect(decodeURIComponent(mysql.directUri)).toContain(
    'ssl-mode=VERIFY_IDENTITY&ssl-ca=/etc/ssl/certs/ca-certificates.crt'
  );
});
it('never overwrites foreign records or removes edited records', async () => {
  expect(() => discoveryFor('mongo', 'outside.example.org', 'cloudflare')).toThrow(/zone/);
  const intent = discoveryFor('mongo', host, 'cloudflare');
  const existing = {
    id: 'e'.repeat(32),
    name: '_mongodb._tcp.srv-orders.example.test',
    type: 'SRV',
    comment: 'owned by someone else',
  };
  const api = vi.fn(async () => Response.json({ success: true, result: [existing] }));
  vi.stubGlobal('fetch', api);
  await expect(syncDns(intent, endpoint)).rejects.toThrow(/already/);
  await syncDns(intent, endpoint, true);
  existing.comment = 'servermon-db:' + intent.owner;
  await expect(syncDns(intent, endpoint, true)).rejects.toThrow(/edited/);
  expect(api).toHaveBeenCalledTimes(3);
});
async function listener() {
  const sock = net.createServer().listen(0, bind);
  await once(sock, 'listening');
  return { sock, port: (sock.address() as net.AddressInfo).port };
}
it('skips busy ports, persists a managed record, and retries safe DNS deletion after restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'srv-gateway-'));
  const occupied = await listener();
  const free = await listener();
  free.sock.close();
  const port = free.port;
  vi.stubEnv('SERVERMON_DB_PUBLIC_PORTS', occupied.port + ',' + port);
  srv.mockResolvedValue([{ ...answer, port }]);
  const tunnel = new TunnelHub(
    async () => false,
    () => {}
  );
  const make = () =>
    new DatabaseGateway(bind, root, async () => ({ host, port: occupied.port }), tunnel);
  let gateway = make();
  let records: unknown[] = [];
  let fail = true;
  const api = vi.fn(async (url: string, opts: RequestInit) => {
    expect(url).toMatch(/^https:\/\/api.cloudflare.com\/client\/v4\/zones\//);
    if (opts.method === 'POST')
      records = [{ id: 'f'.repeat(32), ...JSON.parse(String(opts.body)) }];
    if (opts.method === 'DELETE') {
      if (fail) return Response.json({ success: false }, { status: 503 });
      records = [];
    }
    return Response.json({ success: true, result: records });
  });
  vi.stubGlobal('fetch', api);
  try {
    const route = await gateway.publish({ ...spec, engine: 'mongo', srv: 'cloudflare' });
    expect(route.port).toBe(port);
    expect(route.srv?.state).toBe('verified');
    expect(records).toMatchObject([
      { name: '_mongodb._tcp.srv-orders.example.test', data: { target: host, port } },
    ]);
    expect(readFileSync(join(root, '.gateway.json'), 'utf8')).not.toContain('test-secret');
    expect(route).not.toHaveProperty('discovery');
    await gateway.configureSrv('hub', id, 'mongo', 'cloudflare');
    expect(api.mock.calls.filter(([, o]) => o.method === 'POST')).toHaveLength(1);
    await expect(gateway.revoke('hub', id)).rejects.toThrow(/pending/);
    expect(gateway.list()).toEqual([]);
    await expect(gateway.reserve({ ...spec, port })).rejects.toThrow(/cleanup/);
    gateway.shutdown();
    fail = false;
    gateway = make();
    await vi.waitFor(() => expect(records).toEqual([]));
    expect(JSON.parse(readFileSync(join(root, '.gateway.json'), 'utf8')).pendingDeletes).toEqual(
      []
    );
    expect(gateway.list()).toEqual([]);
  } finally {
    gateway.shutdown();
    occupied.sock.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('preserves manual discovery on an existing endpoint if Cloudflare reports a conflict', async () => {
  const root = mkdtempSync(join(tmpdir(), 'srv-mode-'));
  const free = await listener();
  free.sock.close();
  const port = free.port;
  srv.mockResolvedValue([{ ...answer, port }]);
  const tunnel = new TunnelHub(
    async () => false,
    () => {}
  );
  const gateway = new DatabaseGateway(
    bind,
    root,
    async () => ({ host, port: port === 5432 ? 5433 : 5432 }),
    tunnel
  );
  const api = vi.fn(async () =>
    Response.json({
      success: true,
      result: [{ id: 'c'.repeat(32), type: 'SRV', name: '_mongodb._tcp.srv-orders.example.test' }],
    })
  );
  vi.stubGlobal('fetch', api);
  try {
    const publish = { ...spec, port, engine: 'mongo' as const };
    await expect(gateway.publish({ ...publish, srv: 'cloudflare' })).rejects.toThrow(/already/);
    expect(gateway.list()).toEqual([]);
    const manual = await gateway.publish({ ...publish, srv: 'manual' });
    expect(manual.srv?.state).toBe('verified');
    await expect(gateway.configureSrv('hub', id, 'mongo', 'cloudflare')).rejects.toThrow(/already/);
    expect(gateway.list()[0].srv).toEqual(manual.srv);
    expect(
      JSON.parse(readFileSync(join(root, '.gateway.json'), 'utf8')).endpoints[0].discovery.mode
    ).toBe('manual');
  } finally {
    gateway.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});
