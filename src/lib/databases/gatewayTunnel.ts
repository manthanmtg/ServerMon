import {
  publicEngine,
  material,
  publicIdentity,
  secureDatabaseStream,
  type Identity,
} from './publicTls';
import { openInventory } from './hubInventory';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import { once } from 'node:events';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';

const log = createLogger('databases:tunnel');
const deadline = 15_000;
const maxFrame = 4 * 1024 * 1024;
const maxPending = 64;
const heartbeat = 10_000;
const token = z.uuid();
const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const target = z.object({ id: objectId, host: z.hostname() });
const request = z.object({
  nonce: token,
  expires: z.number().int(),
  command: z.discriminatedUnion('type', [
    z.object({ type: z.literal('operation'), value: z.unknown() }),
    target.extend({
      type: z.literal('probe'),
      engine: publicEngine.optional(),
      pair: material.optional(),
    }),
    target.extend({
      type: z.literal('tls-stream'),
      engine: publicEngine,
      fingerprint: z.string().length(95),
    }),
    target.extend({ type: z.literal('stream') }),
  ]),
});

export type ResolveTarget = (id: string) => Promise<{
  port: number;
  host: string;
  engine?: z.infer<typeof publicEngine>;
  ca?: string;
} | null>;
export type AuthorizeNode = (nodeId: string) => Promise<boolean>;
type Command = z.infer<typeof request>['command'];
type Credentials = { key: Buffer; cert: Buffer; ca: Buffer };
type Peer = {
  socket: tls.TLSSocket;
  fingerprint: string;
  pending: Map<string, { finish: (result?: { value: unknown }) => void; stream: boolean }>;
};

export function tunnelCredentials(): Credentials {
  return {
    key: readFileSync(process.env.SERVERMON_DB_TUNNEL_KEY || ''),
    cert: readFileSync(process.env.SERVERMON_DB_TUNNEL_CERT || ''),
    ca: readFileSync(process.env.SERVERMON_DB_TUNNEL_CA || ''),
  };
}

function guard(socket: net.Socket, timeout = deadline) {
  socket.on('error', () => socket.destroy());
  socket.on('timeout', () => socket.destroy(new Error('Database socket timed out')));
  socket.setTimeout(timeout);
  return socket;
}

export function forward(client: net.Socket, backend: net.Socket) {
  if (client.destroyed || backend.destroyed) {
    client.destroy();
    backend.destroy();
    return;
  }
  client.setTimeout(3_600_000);
  backend.setTimeout(3_600_000);
  client.once('close', () => backend.destroy());
  backend.once('close', () => client.destroy());
  client.pipe(backend).pipe(client);
}

export async function resolvedTarget(resolve: ResolveTarget, { id, host }: z.infer<typeof target>) {
  const record = await resolve(id);
  if (
    !record ||
    record.host.toLowerCase() !== host ||
    !z.number().int().min(1).max(65535).safeParse(record.port).success
  ) {
    throw new Error('Database is not ready or the TLS hostname differs');
  }
  return record;
}
export async function connectLocal(port: number) {
  const socket = guard(net.connect({ host: '127.0.0.1', port }));
  await once(socket, 'connect');
  return socket;
}

// The first frame identifies either a control connection or one single-use stream.
// Read exactly one frame at a time so a coalesced database greeting stays in the socket.
function send(socket: tls.TLSSocket, body: unknown) {
  const data = Buffer.from(JSON.stringify(body));
  if (socket.destroyed || data.length > maxFrame || socket.writableLength > maxFrame) {
    throw new Error('Database tunnel unavailable or payload too large');
  }
  const header = Buffer.alloc(4);
  header.writeUInt32BE(data.length);
  socket.write(Buffer.concat([header, data]));
}

async function readFrame(socket: tls.TLSSocket): Promise<unknown> {
  async function read(length: number) {
    const chunks: Buffer[] = [];
    let remaining = length;
    while (!socket.destroyed && !socket.readableEnded) {
      const data = socket.read(Math.min(remaining, socket.readableLength)) as Buffer | null;
      if (data) {
        chunks.push(data);
        remaining -= data.length;
        if (!remaining) return Buffer.concat(chunks, length);
        continue;
      }
      await new Promise<void>((resolve) => {
        const done = () => {
          socket.off('close', done);
          socket.off('readable', done);
          resolve();
        };
        socket.once('readable', done);
        socket.once('close', done);
      });
    }
    throw new Error('Database tunnel closed');
  }
  const length = (await read(4)).readUInt32BE();
  if (length < 1 || length > maxFrame) throw new Error('Invalid database tunnel frame');
  return JSON.parse((await read(length)).toString('utf8'));
}

function watch(socket: tls.TLSSocket, snapshot?: () => unknown) {
  const expiry = Date.parse(socket.getPeerCertificate().valid_to);
  socket.setTimeout(0);
  let lastSeen = Date.now();
  const timer = setInterval(() => {
    try {
      if (!(expiry > Date.now()) || Date.now() - lastSeen > heartbeat * 3) socket.destroy();
      else send(socket, snapshot?.() ?? null);
    } catch {
      socket.destroy();
    }
  }, heartbeat);
  socket.once('close', () => clearInterval(timer));
  return () => {
    lastSeen = Date.now();
  };
}

export class TunnelHub {
  private peers = new Map<string, Peer>();

  constructor(
    private authorize: AuthorizeNode,
    private disconnected: (nodeId: string) => void,
    private inventory?: (nodeId: string) => unknown
  ) {}

  disconnect(nodeId: string) {
    this.peers.get(nodeId)?.socket.destroy();
  }

  listen(host: string, port: number, credentials: Credentials) {
    const server = this.listener(credentials);
    server.listen({ port, host, exclusive: true, ipv6Only: true });
    return server;
  }

  listener(credentials: Credentials, allowed?: (id: string, fingerprint: string) => boolean) {
    const server = tls.createServer(
      {
        ...credentials,
        minVersion: 'TLSv1.3',
        requestCert: true,
        rejectUnauthorized: true,
        handshakeTimeout: deadline,
      },
      (socket) => {
        guard(socket);
        void this.accept(socket, allowed).catch(() => socket.destroy());
      }
    );
    server.maxConnections = 1024;
    server.on('error', () => log.error('Cannot bind database tunnel listener'));
    return server;
  }

  private async accept(
    socket: tls.TLSSocket,
    allowed?: (id: string, fingerprint: string) => boolean
  ) {
    const cert = socket.getPeerCertificate();
    const nodeId = objectId.parse(cert.subject.CN);
    const hello = z
      .object({ nodeId: objectId, stream: token.optional(), inventory: z.boolean().optional() })
      .parse(await readFrame(socket));
    if (!socket.authorized || hello.nodeId !== nodeId) throw new Error('Invalid identity');
    if (allowed && !allowed(nodeId, cert.fingerprint256)) throw new Error('Revoked identity');
    if (hello.stream) {
      const peer = this.peers.get(nodeId);
      const pending = peer?.pending.get(hello.stream);
      if (!pending?.stream || peer?.fingerprint !== cert.fingerprint256) {
        throw new Error('Unassigned stream');
      }
      pending.finish({ value: socket });
      return;
    }
    if (
      !(await this.authorize(nodeId)) ||
      this.peers.has(nodeId) ||
      socket.destroyed ||
      (allowed && !allowed(nodeId, cert.fingerprint256))
    ) {
      throw new Error('Unauthorized or duplicate database peer');
    }
    const peer: Peer = { socket, fingerprint: cert.fingerprint256, pending: new Map() };
    this.peers.set(nodeId, peer);
    const refresh = setInterval(() => {
      void this.authorize(nodeId).then(
        (allowed) => {
          if (!allowed) socket.destroy();
        },
        () => socket.destroy()
      );
    }, 2 * heartbeat);
    socket.once('close', () => {
      clearInterval(refresh);
      this.peers.delete(nodeId);
      for (const pending of peer.pending.values()) pending.finish();
      this.disconnected(nodeId);
    });
    const snapshot = hello.inventory && this.inventory ? () => this.inventory?.(nodeId) : undefined;
    if (snapshot) send(socket, snapshot());
    const seen = watch(socket, snapshot);
    while (!socket.destroyed) {
      const frame = await readFrame(socket);
      seen();
      if (frame === null) continue;
      const response = z
        .object({ nonce: token, ok: z.boolean(), value: z.unknown().optional() })
        .parse(frame);
      const pending = peer.pending.get(response.nonce);
      if (pending)
        pending.finish(response.ok && !pending.stream ? { value: response.value } : undefined);
    }
  }

  nodes() {
    return [...this.peers.keys()];
  }

  async call(nodeId: string, command: Command): Promise<unknown> {
    const peer = this.peers.get(nodeId);
    if (
      !peer ||
      !(await this.authorize(nodeId)) ||
      peer !== this.peers.get(nodeId) ||
      peer.socket.destroyed
    ) {
      throw new Error('Database node offline or unauthorized');
    }
    if (peer.pending.size >= maxPending) throw new Error('Database node busy');
    const nonce = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(), command.type === 'operation' ? 120_000 : deadline);
      function finish(result?: { value: unknown }) {
        clearTimeout(timer);
        peer?.pending.delete(nonce);
        if (result) resolve(result.value);
        else
          reject(
            new Error(
              'Database node request failed or timed out. Check operation status before retrying.'
            )
          );
      }
      peer.pending.set(nonce, {
        finish,
        stream: command.type === 'stream' || command.type === 'tls-stream',
      });
      try {
        send(peer.socket, { nonce, expires: Date.now() + deadline, command });
      } catch {
        finish();
      }
    });
  }
}

export function startNode(
  nodeId: string,
  host: string,
  port: number,
  credentials: Credentials,
  handle: (operation: unknown) => Promise<unknown>,
  resolve: ResolveTarget,
  transport?: () => import('node:stream').Duplex,
  hubOrigin?: string
) {
  objectId.parse(nodeId);
  z.hostname()
    .refine((name) => !net.isIP(name))
    .parse(host);
  const dial = () => {
    const socket = tls.connect({
      ...(transport ? { socket: transport() } : { host, port }),
      servername: host,
      ...credentials,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.3',
    });
    guard(socket);
    return socket;
  };
  const streams = new Set<net.Socket>();
  const identities = new Map<string, { identity: Identity; until: number }>();
  function expire() {
    for (const [id, entry] of identities) if (Date.now() >= entry.until) identities.delete(id);
  }
  const sweep = setInterval(expire, 30000);
  sweep.unref();
  let control: tls.TLSSocket;
  let retry: NodeJS.Timeout | undefined;
  let stopped = false;
  let running = 0;

  async function processRequest(
    socket: tls.TLSSocket,
    { command, nonce, expires }: z.infer<typeof request>
  ) {
    if (Date.now() >= expires || running >= maxPending) {
      send(socket, { nonce, ok: false });
      return;
    }
    running++;
    try {
      if (command.type === 'operation') {
        send(socket, { nonce, ok: true, value: await handle(command.value) });
      } else {
        const record = await resolvedTarget(resolve, command);
        const localPort = record.port;
        const engine = command.type !== 'stream' ? command.engine : undefined;
        if (
          engine &&
          (!record.ca || engine !== record.engine || socket !== control || socket.destroyed)
        )
          throw new Error('Public TLS unavailable');
        const cached = identities.get(command.id);
        if (command.type === 'probe') {
          if (!engine) {
            send(socket, { nonce, ok: true, value: true });
            return;
          }
          const identity = command.pair
            ? publicIdentity(command.host, command.pair)
            : cached?.identity;
          if (identity && identity.host === command.host && Date.now() < identity.expires) {
            identities.set(command.id, { identity, until: Date.now() + 90000 });
            send(socket, { nonce, ok: true, value: identity.fingerprint });
          } else send(socket, { nonce, ok: true, value: 'ready' });
          return;
        }
        if (
          command.type === 'tls-stream' &&
          (!cached ||
            cached.until <= Date.now() ||
            cached.identity.host !== command.host ||
            cached.identity.fingerprint !== command.fingerprint)
        )
          throw new Error('Missing public identity');
        if (socket.destroyed || streams.size >= 512 || Date.now() >= expires)
          throw new Error('Unavailable');
        const backend = await connectLocal(localPort);
        if (socket.destroyed || Date.now() >= expires) {
          backend.destroy();
          return;
        }
        const stream = dial();
        streams.add(stream);
        stream.once('close', () => streams.delete(stream));
        try {
          await once(stream, 'secureConnect');
          send(stream, { nodeId, stream: nonce });
          if (command.type === 'tls-stream') {
            const secure = await secureDatabaseStream(
              stream,
              backend,
              command.engine,
              cached!.identity,
              record.ca!
            );
            forward(secure.client, secure.backend);
          } else forward(stream, backend);
        } catch {
          stream.destroy();
          backend.destroy();
          throw new Error('Stream unavailable');
        }
      }
    } catch {
      send(socket, { nonce, ok: false });
    } finally {
      running--;
    }
  }

  async function serve(socket: tls.TLSSocket) {
    await once(socket, 'secureConnect');
    const session = openInventory(nodeId, hubOrigin);
    socket.once('close', session.close);
    send(socket, { nodeId, inventory: true });
    const seen = watch(socket);
    while (!socket.destroyed) {
      const frame = await readFrame(socket);
      seen();
      if (frame === null) continue;
      if (typeof frame === 'object' && 'type' in frame && frame.type === 'inventory') {
        session.receive(frame);
        continue;
      }
      void processRequest(socket, request.parse(frame)).catch(() => socket.destroy());
    }
  }

  function connect() {
    control = dial();
    control.once('close', () => {
      identities.clear();
      for (const stream of streams) stream.destroy();
      if (!stopped) retry = setTimeout(connect, 5_000);
    });
    void serve(control).catch(() => control.destroy());
  }
  connect();
  return () => {
    stopped = true;
    clearInterval(sweep);
    clearTimeout(retry);
    control.destroy();
  };
}
