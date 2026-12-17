import { createPrivateKey, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import type { Socket } from 'node:net';
import { connect, createSecureContext, TLSSocket } from 'node:tls';
import { z } from 'zod';
import type { DatabaseTemplateId } from '@/modules/databases/types';

export const publicEngine = z.enum(['mongo', 'postgres', 'mysql']);
export const material = z.object({
  cert: z.string().max(65536),
  key: z.string().max(16384),
});
export type Material = z.infer<typeof material>;

export function publicIdentity(host: string, pair: Material) {
  const leaf = new X509Certificate(pair.cert);
  const expires = Date.parse(leaf.validTo);
  // Never export a wildcard or a certificate shared with another service.
  if (
    leaf.ca ||
    leaf.subjectAltName !== 'DNS:' + host ||
    !leaf.checkHost(host, { subject: 'never', wildcards: false }) ||
    !leaf.checkPrivateKey(createPrivateKey(pair.key)) ||
    !(Date.parse(leaf.validFrom) <= Date.now() && Date.now() < expires)
  )
    throw new Error('Invalid public endpoint certificate');
  return {
    host,
    expires,
    fingerprint: leaf.fingerprint256,
    context: createSecureContext({ ...pair, minVersion: 'TLSv1.2' }),
  };
}
export type Identity = ReturnType<typeof publicIdentity>;

async function read(socket: Socket, bytes: number, signal: AbortSignal): Promise<Buffer> {
  for (;;) {
    const data = socket.read(bytes);
    if (data) return data;
    if (socket.destroyed || socket.readableEnded) throw new Error('Connection closed');
    await once(socket, 'readable', { signal });
  }
}

// Only negotiate TLS. Never parse credentials or relay plaintext startup data.
async function negotiate(
  engine: DatabaseTemplateId,
  client: Socket,
  backend: Socket,
  signal: AbortSignal
) {
  if (engine === 'postgres') {
    const ssl = Buffer.from('0000000804d2162f', 'hex');
    let request = await read(client, 8, signal);
    if (request.equals(Buffer.from('0000000804d21630', 'hex'))) {
      client.write('N'); // GSS encryption negotiation precedes SSLRequest.
      request = await read(client, 8, signal);
    }
    if (!request.equals(ssl)) throw new Error('Expected PostgreSQL SSLRequest');
    backend.write(ssl);
    if ((await read(backend, 1, signal))[0] !== 83) throw new Error('Backend requires TLS');
    client.write('S');
  } else if (engine === 'mysql') {
    const header = await read(backend, 4, signal);
    const length = header.readUIntLE(0, 3);
    if (header[3] !== 0 || length < 20 || length > 65535) throw new Error('Bad greeting');
    const greeting = await read(backend, length, signal);
    const end = greeting.indexOf(0, 1);
    if (greeting[0] !== 10 || end < 2 || !(greeting.readUInt16LE(end + 14) & 0x0800))
      throw new Error('Missing MySQL TLS capability');
    client.write(Buffer.concat([header, greeting]));
    const request = await read(client, 36, signal);
    if (
      request.readUIntLE(0, 3) !== 32 ||
      request[3] !== 1 ||
      (request.readUInt32LE(4) & 0xa00) !== 0xa00
    )
      throw new Error('Expected MySQL SSLRequest');
    backend.write(request);
  }
}

export async function secureDatabaseStream(
  client: Socket,
  backend: Socket,
  engine: DatabaseTemplateId,
  identity: Identity,
  ca: string
) {
  const signal = AbortSignal.timeout(15000);
  let front: TLSSocket | undefined;
  let back: TLSSocket | undefined;
  try {
    if (Date.now() >= identity.expires) throw new Error('Expired certificate');
    await negotiate(engine, client, backend, signal);
    front = new TLSSocket(client, { isServer: true, secureContext: identity.context });
    back = connect({
      socket: backend,
      ca,
      servername: identity.host,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
    });
    for (const socket of [front, back]) socket.on('error', () => socket.destroy());
    await Promise.all([once(front, 'secure', { signal }), once(back, 'secureConnect', { signal })]);
    if (!back.authorized || (front.servername && front.servername !== identity.host))
      throw new Error('Database TLS identity mismatch');
    return { client: front, backend: back };
  } catch {
    front?.destroy();
    back?.destroy();
    client.destroy();
    backend.destroy();
    throw new Error('Database TLS handshake failed');
  }
}
