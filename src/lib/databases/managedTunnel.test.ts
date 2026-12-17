// @vitest-environment node
import { generateKeyPairSync, randomUUID, X509Certificate } from 'node:crypto';
import net from 'node:net';
import { createServer } from 'node:https';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { TunnelHub } from './gatewayTunnel';
import { ManagedTunnel } from './managedTunnel';
import { connectManaged } from './managedClient';
import { issueTunnelCertificates } from './tunnelTestFixtures';

const nodeId = '0123456789abcdef01234567';
it('enrolls a node over HTTPS, validates mTLS, reconnects with a new grant, then revokes it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'enroll-test-'));
  const { hub } = issueTunnelCertificates(dir, nodeId);
  const server = createServer(hub);
  const db = net.createServer((socket) => socket.pipe(socket));
  db.listen(0, '127.0.0.1');
  await once(db, 'listening');
  const backend = db.address() as net.AddressInfo;
  const tunnel = new TunnelHub(
    async (id) => id === nodeId,
    () => {}
  );
  const sessions = new ManagedTunnel(tunnel);
  server.on('upgrade', (req, socket, head) => sessions.upgrade(req, socket, head));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let stop: (() => void) | undefined;
  try {
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error();
    const url = 'wss://localhost:' + addr.port + '/api/fleet/public/database-tunnel';
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const key = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const generation = randomUUID();
    const grant = await sessions.grant(nodeId, generation, spki);
    expect(new X509Certificate(grant.cert).checkPrivateKey(privateKey)).toBe(true);
    expect((await sessions.grant(nodeId, generation, spki)).serial).toBe(grant.serial);
    const client = (g: typeof grant) =>
      connectManaged(
        nodeId,
        { ...g, url, key },
        async (data) => data,
        async () => ({ host: 'orders.example.com', port: backend.port }),
        hub.ca
      );
    stop = client(grant);
    await vi.waitFor(() => expect(tunnel.nodes()).toEqual([nodeId]), { timeout: 4000 });
    expect(await tunnel.call(nodeId, { type: 'operation', value: { kind: 'list' } })).toEqual({
      kind: 'list',
    });
    const stream = (await tunnel.call(nodeId, {
      type: 'stream',
      id: nodeId,
      host: 'orders.example.com',
    })) as net.Socket;
    const payload = Buffer.from('test database traffic');
    stream.write(payload);
    expect((await once(stream, 'data'))[0]).toEqual(payload);
    stream.destroy();
    stop();
    await vi.waitFor(() => expect(tunnel.nodes()).toEqual([]));
    const next = await sessions.grant(nodeId, randomUUID(), spki);
    expect(next.serial).not.toBe(grant.serial);
    stop = client(next);
    await vi.waitFor(() => expect(tunnel.nodes()).toEqual([nodeId]), { timeout: 4000 });
    sessions.revoke(nodeId);
    await vi.waitFor(() => expect(tunnel.nodes()).toEqual([]));
    await expect(
      tunnel.call(nodeId, { type: 'operation', value: { kind: 'list' } })
    ).rejects.toThrow();
  } finally {
    stop?.();
    db.close();
    server.close();
    rmSync(dir, { force: true, recursive: true });
  }
}, 15000);
