/** @vitest-environment node */
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { fsyncSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import tls from 'node:tls';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { GatewayFirewall } from './gatewayFirewall';
import { DatabaseGateway, gatewayEnabled, publishEndpoint } from './gateway';
import { startNode, TunnelHub } from './gatewayTunnel';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, fsyncSync: vi.fn(fs.fsyncSync) };
});
vi.mock('node:dns/promises', () => ({
  resolve4: async (host: string) => (host === 'v6.test' ? [] : ['127.0.0.1']),
  resolve6: async (host: string) => (host === 'orders.test' ? [] : ['::1']),
}));

const bind = '127.0.0.1';
const nodeId = '0123456789abcdef01234567';
const spec = {
  id: 'abcdef0123456789abcdef01',
  nodeId: 'hub',
  host: 'orders.test',
  port: 15432,
  cidrs: ['127.0.0.1/32'],
};

function portOf(server: net.Server) {
  return (server.address() as net.AddressInfo).port;
}

async function serve() {
  const server = net.createServer((client) => {
    client.on('error', () => client.destroy());
    client.write('greeting');
    client.pipe(client);
  });
  server.listen(0, bind);
  await once(server, 'listening');
  return server;
}

function certificates(root: string) {
  function run(...args: string[]) {
    execFileSync('openssl', args, { cwd: root, stdio: 'ignore' });
  }
  run(
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    'ca.key',
    '-subj',
    '/CN=temporary-test',
    '-days',
    '1',
    '-out',
    'ca.pem'
  );
  function issue(name: string, usage: string) {
    run(
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'key',
      '-subj',
      '/CN=' + name,
      '-out',
      'csr'
    );
    writeFileSync(path.join(root, 'ext'), usage);
    run(
      'x509',
      '-req',
      '-in',
      'csr',
      '-CA',
      'ca.pem',
      '-CAkey',
      'ca.key',
      '-CAcreateserial',
      '-days',
      '1',
      '-extfile',
      'ext',
      '-out',
      'cert'
    );
    return {
      key: readFileSync(path.join(root, 'key')),
      cert: readFileSync(path.join(root, 'cert')),
      ca: readFileSync(path.join(root, 'ca.pem')),
    };
  }
  return {
    hub: issue('localhost', 'extendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost'),
    node: issue(nodeId, 'extendedKeyUsage=clientAuth'),
    db: issue('v6.test', 'extendedKeyUsage=serverAuth\nsubjectAltName=DNS:v6.test'),
  };
}

describe('database gateway', () => {
  it('requires an explicit gateway configuration', async () => {
    expect(gatewayEnabled()).toBe(false);
    await expect(publishEndpoint(spec)).rejects.toThrow(/disabled/);
  });

  it('checks and releases real hub ports, skips local backends and rechecks on publication', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'db-ports-'));
    const tunnel = new TunnelHub(
      async () => false,
      () => {}
    );
    const busy = await serve();
    const backend = await serve();
    const temp = await serve();
    const port = portOf(temp);
    const gateway = new DatabaseGateway(
      bind,
      root,
      async () => ({ port: portOf(backend), host: spec.host }),
      tunnel
    );
    try {
      vi.stubEnv('SERVERMON_DB_PUBLIC_PORTS', [portOf(busy), portOf(backend), port].join(','));
      await expect(gateway.checkPort('mongo')).rejects.toThrow(/No available hub port/);
      temp.close();
      expect(await gateway.checkPort('mongo', portOf(busy))).toEqual({
        port: portOf(busy),
        available: false,
      });
      expect(await gateway.checkPort('mongo', port, port)).toEqual({ port, available: false });
      expect(await gateway.checkPort('mongo', undefined, portOf(backend))).toEqual({
        port,
        available: true,
      });
      expect(gateway.list()).toEqual([]);
      temp.listen(port, bind);
      await once(temp, 'listening');
      await expect(gateway.publish({ ...spec, port })).rejects.toThrow(/port unavailable/);
      temp.close();
      const published = await gateway.publish(
        { ...spec, engine: 'mongo', port: undefined },
        portOf(backend)
      );
      expect(published.port).toBe(port);
      expect(await gateway.checkPort('mongo', port)).toEqual({ port, available: false });
    } finally {
      vi.unstubAllEnvs();
      gateway.shutdown();
      busy.close();
      backend.close();
      temp.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('persists firewall intent, rejects stale requests and retries failed cleanup before port reuse', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'db-fw-'));
    const tunnel = new TunnelHub(
      async () => false,
      () => {}
    );
    const temp = await serve();
    const port = portOf(temp);
    temp.close();
    const fw = new GatewayFirewall();
    const open = vi.spyOn(fw, 'open').mockResolvedValue();
    const close = vi.spyOn(fw, 'close').mockResolvedValue();
    const inspect = vi.spyOn(fw, 'inspect').mockResolvedValue('managed');
    const make = () =>
      new DatabaseGateway(
        bind,
        root,
        async () => ({ port: 5432, host: spec.host }),
        tunnel,
        undefined,
        fw
      );
    let gateway = make();
    try {
      inspect.mockResolvedValueOnce('unavailable');
      await expect(gateway.reserve({ ...spec, port, manageFirewall: true })).rejects.toThrow(
        /UFW must be active/
      );
      expect(close).not.toHaveBeenCalled();
      await gateway.reserve({ ...spec, port });
      expect(open).not.toHaveBeenCalled();
      await expect(gateway.openFirewall('hub', spec.id, port, [], true)).rejects.toThrow(/changed/);
      expect(open).not.toHaveBeenCalled();
      await gateway.openFirewall('hub', spec.id, port, spec.cidrs);
      expect(open).toHaveBeenCalledTimes(1);
      gateway.shutdown();
      gateway = make();
      await vi.waitFor(() => expect(gateway.list()[0]?.firewall).toBe('managed'));
      expect(open).toHaveBeenCalledTimes(1);
      close.mockRejectedValueOnce(Error('unavailable'));
      await expect(gateway.revoke('hub', spec.id)).rejects.toThrow(/cleanup is pending/);
      expect(gateway.list()).toHaveLength(0);
      await expect(gateway.checkPort('mongo', port)).resolves.toEqual({ port, available: false });
      await gateway.revoke('hub', spec.id);
      expect(close).toHaveBeenCalledTimes(2);
      open.mockRejectedValueOnce(Error('conflict'));
      await expect(gateway.reserve({ ...spec, port, manageFirewall: true })).rejects.toThrow(
        /conflict/
      );
      expect(gateway.list()).toHaveLength(0);
      expect(close).toHaveBeenCalledTimes(3);
      const endpoint = await gateway.reserve({ ...spec, port, manageFirewall: true });
      expect(endpoint.firewall).toBe('managed');
      await gateway.revoke('hub', spec.id);
      expect(close).toHaveBeenCalledTimes(4);
    } finally {
      gateway.shutdown();
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('rejects unsafe sources, DNS drift, failed health and ports in use', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'db-gateway-'));
    const tunnel = new TunnelHub(
      async () => false,
      () => {}
    );
    const gateway = new DatabaseGateway(bind, root, async () => null, tunnel);
    const backend = await serve();
    try {
      expect(() => new DatabaseGateway('0.0.0.0', root, async () => null, tunnel)).toThrow(
        /explicit/
      );
      for (const cidrs of [[], ['0.0.0.0/0'], ['::1/128'], ['127.0.0.1']]) {
        await expect(gateway.reserve({ ...spec, cidrs })).rejects.toThrow();
      }
      await expect(gateway.reserve({ ...spec, allowAll: true })).rejects.toThrow(/either/);
      await expect(gateway.reserve({ ...spec, allowAll: false, cidrs: [] })).rejects.toThrow(
        /either/
      );
      const port = portOf(backend);
      await expect(gateway.reserve({ ...spec, port })).rejects.toThrow(/port unavailable/);
      backend.close();
      await expect(gateway.reserve({ ...spec, port, host: 'wrong.test' })).rejects.toThrow(/DNS/);
      await expect(gateway.reserve({ ...spec, port })).rejects.toThrow(/not ready/);
      expect(gateway.list()).toEqual([]);
    } finally {
      gateway.shutdown();
      backend.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rolls back post-rename failures and keeps unconfirmed rollbacks visible for revocation', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'db-publish-'));
    const tunnel = new TunnelHub(
      async () => false,
      () => {}
    );
    const temp = await serve();
    const port = portOf(temp);
    temp.close();
    const gateway = new DatabaseGateway(
      bind,
      root,
      async () => ({ port: 5432, host: spec.host }),
      tunnel
    );
    const fail = () => {
      throw new Error('fsync failed');
    };
    try {
      vi.mocked(fsyncSync).mockImplementationOnce(fail);
      await expect(gateway.reserve({ ...spec, port })).rejects.toThrow('fsync failed');
      expect(gateway.list()).toEqual([]);
      expect(JSON.parse(readFileSync(path.join(root, '.gateway.json'), 'utf8')).endpoints).toEqual(
        []
      );
      vi.mocked(fsyncSync).mockImplementationOnce(fail).mockImplementationOnce(fail);
      await expect(gateway.reserve({ ...spec, port })).rejects.toThrow(/rollback unconfirmed/);
      expect(gateway.list()).toMatchObject([{ status: 'blocked' }]);
      await gateway.revoke('hub', spec.id);
      expect(gateway.list()).toEqual([]);
    } finally {
      vi.mocked(fsyncSync).mockReset();
      gateway.shutdown();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('queues restored endpoint probes per node and does not saturate the tunnel', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'db-probes-'));
    const tunnel = new TunnelHub(
      async () => true,
      () => {}
    );
    let peak = 0;
    let active = 0;
    vi.spyOn(tunnel, 'call').mockImplementation(async () => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active--;
      return true;
    });
    const temporary = await Promise.all(Array.from({ length: 24 }, serve));
    const endpoints = temporary.map((server, index) => ({
      ...spec,
      nodeId,
      id: index.toString(16).padStart(24, '0'),
      port: portOf(server),
    }));
    temporary.forEach((server) => server.close());
    writeFileSync(path.join(root, '.gateway.json'), JSON.stringify({ bind, endpoints }));
    const gateway = new DatabaseGateway(bind, root, async () => null, tunnel);
    try {
      await vi.waitFor(() =>
        expect(gateway.list().filter((item) => item.status === 'listening')).toHaveLength(24)
      );
      expect(peak).toBeLessThanOrEqual(16);
      expect(tunnel.call).toHaveBeenCalledTimes(24);
    } finally {
      gateway.shutdown();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('checks source before dialing and restores only unrevoked listeners', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'db-gateway-'));
    const tunnel = new TunnelHub(
      async () => false,
      () => {}
    );
    const backend = await serve();
    const temp = await serve();
    const port = portOf(temp);
    temp.close();
    const resolve = vi.fn(async () => ({ port: portOf(backend), host: spec.host }));
    let gateway = new DatabaseGateway(bind, root, resolve, tunnel);
    try {
      const pending = gateway.reserve({ ...spec, port });
      const rejected = expect(pending).rejects.toThrow();
      await gateway.revoke('hub', spec.id);
      await rejected;
      expect(gateway.list()).toEqual([]);
      resolve.mockClear();
      await gateway.reserve({ ...spec, port, cidrs: ['192.0.2.0/24'] });
      await once(net.connect(port, bind), 'close');
      expect(resolve).toHaveBeenCalledTimes(1);
      await gateway.revoke('hub', spec.id);
      await gateway.reserve({ ...spec, port, allowAll: true, cidrs: [] });
      await expect(gateway.reserve({ ...spec, port, id: nodeId })).rejects.toThrow(/reserved/);
      gateway.shutdown();
      gateway = new DatabaseGateway(bind, root, resolve, tunnel);
      await vi.waitFor(() => expect(gateway.list()[0].status).toBe('listening'));
      expect(gateway.list()[0]).toMatchObject({ allowAll: true, cidrs: [] });
      const client = net.connect(port, bind);
      expect((await once(client, 'data'))[0].toString()).toBe('greeting');
      const revoked = gateway.revoke('hub', spec.id, 1000);
      expect(gateway.list()[0].status).toBe('draining');
      client.end();
      await revoked;
      gateway.shutdown();
      gateway = new DatabaseGateway(bind, root, resolve, tunnel);
      expect(gateway.list()).toEqual([]);
    } finally {
      gateway.shutdown();
      backend.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('carries verified database TLS over IPv6 ingress and mTLS, then cuts live sessions on revoke', async ({
    skip,
  }) => {
    const ipv6 = net.createServer();
    ipv6.listen(0, '::1');
    try {
      await once(ipv6, 'listening');
    } catch (error) {
      if (['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes((error as NodeJS.ErrnoException).code ?? ''))
        return skip();
      throw error;
    }
    const port = portOf(ipv6);
    ipv6.close();
    const root = mkdtempSync(path.join(os.tmpdir(), 'db-tls-'));
    const cert = certificates(root);
    const backend = tls.createServer(cert.db, (client) => {
      client.on('error', () => client.destroy());
      client.pipe(client);
    });
    backend.listen(0, bind);
    await once(backend, 'listening');
    const tunnel = new TunnelHub(
      async (id) => id === nodeId,
      () => {}
    );
    const gateway = new DatabaseGateway('::1', root, async () => null, tunnel);
    const server = tunnel.listen(bind, 0, cert.hub);
    await once(server, 'listening');
    const host = 'v6.test';
    const stop = startNode(
      nodeId,
      'localhost',
      portOf(server),
      cert.node,
      async () => null,
      async () => ({ port: portOf(backend), host })
    );
    try {
      await vi.waitFor(() => expect(tunnel.nodes()).toEqual([nodeId]));
      await gateway.reserve({ ...spec, host, port, nodeId, cidrs: ['::1/128'] });
      const dial = (servername: string) =>
        tls.connect({ host: '::1', port, servername, ca: cert.db.ca });
      await expect(once(dial('wrong.test'), 'secureConnect')).rejects.toMatchObject({
        code: 'ERR_TLS_CERT_ALTNAME_INVALID',
      });
      const client = dial(host);
      await once(client, 'secureConnect');
      expect(client.authorized).toBe(true);
      client.write('native TLS');
      expect((await once(client, 'data'))[0].toString()).toBe('native TLS');
      const closed = once(client, 'close');
      await gateway.revoke(nodeId, spec.id);
      await closed;
      expect(tunnel.nodes()).toEqual([nodeId]);
    } finally {
      stop();
      gateway.shutdown();
      server.close();
      backend.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('authenticates outbound nodes and relays native streams independently of RPC', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'db-tunnel-'));
    const cert = certificates(root);
    const backend = await serve();
    const temp = await serve();
    const port = portOf(temp);
    temp.close();
    const authorize = vi.fn(async (id: string) => id === nodeId);
    const tunnel: TunnelHub = new TunnelHub(authorize, (id) => gateway.disconnect(id));
    const gateway = new DatabaseGateway(bind, root, async () => null, tunnel);
    const server = tunnel.listen(bind, 0, cert.hub);
    await once(server, 'listening');
    const handle = vi.fn(async (op: unknown) => op);
    const resolve = async (id: string) =>
      id === spec.id ? { port: portOf(backend), host: spec.host } : null;
    const start = (id: string) =>
      startNode(id, 'localhost', portOf(server), cert.node, handle, resolve);
    const wrong = start(spec.id);
    let stop = () => {};
    try {
      await once(server, 'secureConnection').then(([socket]) => once(socket, 'close'));
      wrong();
      expect(authorize).not.toHaveBeenCalled();
      stop = start(nodeId);
      await vi.waitFor(() => expect(tunnel.nodes()).toEqual([nodeId]));
      const op = { action: 'status', notes: 'x'.repeat(120_000) };
      await expect(tunnel.call(nodeId, { type: 'operation', value: op })).resolves.toEqual(op);
      await gateway.reserve({ ...spec, nodeId, port });
      const client = net.connect(port, bind);
      expect((await once(client, 'data'))[0].toString()).toBe('greeting');
      const bytes = Buffer.from([0, 1, 0, 0, 0, 3, 255]);
      client.write(bytes);
      expect((await once(client, 'data'))[0]).toEqual(bytes);
      authorize.mockResolvedValueOnce(false);
      await expect(tunnel.call(nodeId, { type: 'operation', value: op })).rejects.toThrow(
        /unauthorized/
      );
      expect(handle).toHaveBeenCalledTimes(1);
      const closed = once(client, 'close');
      stop();
      await closed;
      await vi.waitFor(() => expect(gateway.list()[0].status).toBe('offline'));
      await gateway.revoke(nodeId, spec.id);
      expect(gateway.list()).toEqual([]);
    } finally {
      wrong();
      stop();
      gateway.shutdown();
      server.close();
      backend.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
