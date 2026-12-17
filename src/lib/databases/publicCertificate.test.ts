// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { issueTunnelCertificates } from './tunnelTestFixtures';
import { DatabaseGateway } from './gateway';
import { TunnelHub } from './gatewayTunnel';
import { EndpointCertificate } from './publicCertificate';
import { publicIdentity } from './publicTls';

vi.mock('node:dns/promises', () => ({
  resolve4: async () => ['127.0.0.1'],
  resolve6: async () => [],
}));
const target = { nodeId: 'hub', id: 'a'.repeat(24), host: 'orders.example.test' };
const roots: string[] = [];
function credentials() {
  const root = mkdtempSync(path.join(tmpdir(), 'sm-public-'));
  roots.push(root);
  const ca = issueTunnelCertificates(root, target.id);
  const leaf = ca.endpoint();
  return { root, ca: leaf.ca, pair: { cert: leaf.cert.toString(), key: leaf.key.toString() } };
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it('rejects other hostnames and keys and retains the last valid certificate on renewal failure', async () => {
  const old = credentials();
  const next = credentials();
  expect(() => publicIdentity('other.example.test', old.pair)).toThrow();
  expect(() => publicIdentity(target.host, { ...old.pair, key: next.pair.key })).toThrow();
  const source = vi
    .fn()
    .mockResolvedValueOnce(old.pair)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(next.pair)
    .mockRejectedValue(new Error('offline'));
  const slot = new EndpointCertificate(target, source);
  const first = await slot.get();
  const clock = vi.spyOn(Date, 'now');
  await slot.get();
  await vi.waitFor(() => expect(slot.warning).toBe(true));
  expect(source).toHaveBeenNthCalledWith(2, target, true);
  expect(await slot.get()).toBe(first);
  clock.mockReturnValue(Date.now() + 16 * 60000);
  await slot.get();
  await vi.waitFor(() =>
    expect(slot.active?.identity.fingerprint).not.toEqual(first.identity.fingerprint)
  );
  expect(slot.warning).toBe(false);
  clock.mockReturnValue(slot.active!.identity.expires + 1);
  await expect(slot.get()).rejects.toThrow('Public TLS unavailable');
});

it('restores a local public listener without persisting the key and verifies the private upstream', async () => {
  const { root, ca, pair } = credentials();
  const upstream = credentials();
  const bind = '127.0.0.1';
  const backend = tls
    .createServer(upstream.pair, (socket) => {
      socket.on('error', () => socket.destroy());
      socket.pipe(socket);
    })
    .listen(0, bind);
  await once(backend, 'listening');
  const temp = net.createServer().listen(0, bind);
  await once(temp, 'listening');
  const port = (temp.address() as net.AddressInfo).port;
  temp.close();
  const tunnel = new TunnelHub(
    async () => false,
    () => {}
  );
  const record = {
    host: target.host,
    engine: 'mongo' as const,
    ca: upstream.ca.toString(),
    port: (backend.address() as net.AddressInfo).port,
  };
  const source = vi
    .fn()
    .mockRejectedValueOnce(new Error('invalid certificate'))
    .mockResolvedValue(pair);
  const start = () => new DatabaseGateway(bind, root, async () => record, tunnel, source);
  const spec = {
    ...target,
    port,
    cidrs: [bind + '/32'],
    engine: record.engine,
    tlsMode: 'letsencrypt' as const,
  };
  let gateway = start();
  const dial = () =>
    tls.connect({ host: bind, port, ca, servername: target.host, rejectUnauthorized: true });
  try {
    await expect(gateway.publish(spec)).rejects.toThrow('Public TLS unavailable');
    expect(gateway.list()).toEqual([]);
    expect(await gateway.publish(spec)).toMatchObject({
      tlsMode: 'letsencrypt',
      status: 'listening',
    });
    const stored = readFileSync(path.join(root, '.gateway.json'), 'utf8');
    expect(stored).not.toContain('PRIVATE KEY');
    gateway.shutdown();
    gateway = start();
    await vi.waitFor(() =>
      expect(gateway.list()[0]).toMatchObject({ tlsMode: 'letsencrypt', status: 'listening' })
    );
    const client = dial();
    try {
      await once(client, 'secureConnect');
      expect(client.authorized).toBe(true);
      client.write('hello');
      expect(
        (await once(client, 'data', { signal: AbortSignal.timeout(3000) }))[0].toString()
      ).toBe('hello');
    } finally {
      client.destroy();
    }
    record.ca = ca.toString();
    const wrong = dial();
    wrong.on('error', () => wrong.destroy());
    const data = vi.fn();
    wrong.on('data', data);
    const closed = new Promise<void>((resolve) => wrong.once('close', () => resolve()));
    wrong.write('should never arrive');
    await closed;
    expect(data).not.toHaveBeenCalled();
    await gateway.revoke('hub', target.id);
  } finally {
    gateway.shutdown();
    backend.close();
  }
});
