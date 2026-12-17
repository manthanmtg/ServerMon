import { execFile } from 'node:child_process';
import { createPublicKey, randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { WebSocketServer, createWebSocketStream } from 'ws';
import { tunnelIdentity, type TunnelGrant } from '../fleet/hostingProtocol';
import type { TunnelHub } from './gatewayTunnel';

const run = promisify(execFile);
const day = 86400000;
async function scratch<T>(
  fn: (dir: string, openssl: (...args: string[]) => Promise<void>) => Promise<T>
) {
  const dir = await mkdtemp(path.join(tmpdir(), 'sm-db-hosting-'));
  try {
    return await fn(dir, async (...args) => {
      await run('openssl', args, { cwd: dir, timeout: 12000 });
    });
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}
const keyArgs = ['-nodes', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256'];
// The CA is private to this running hub. On restart, authenticated Fleet heartbeats
// deliver a fresh trust bundle. Database client CAs and database keys never change.
async function authority() {
  return scratch(async (dir, openssl) => {
    const read = (file: string) => readFile(path.join(dir, file));
    await openssl(
      'req',
      '-x509',
      ...keyArgs,
      '-subj',
      '/CN=ServerMon database transport',
      '-days',
      '365',
      '-keyout',
      'ca.key',
      '-out',
      'ca.pem',
      '-addext',
      'basicConstraints=critical,CA:TRUE,pathlen:0',
      '-addext',
      'keyUsage=critical,keyCertSign,cRLSign'
    );
    await openssl(
      'req',
      ...keyArgs,
      '-subj',
      '/CN=' + tunnelIdentity,
      '-keyout',
      'hub.key',
      '-out',
      'hub.csr'
    );
    await writeFile(
      path.join(dir, 'extensions'),
      'extendedKeyUsage=serverAuth\nsubjectAltName=DNS:' + tunnelIdentity
    );
    await openssl(
      'x509',
      '-req',
      '-in',
      'hub.csr',
      '-CA',
      'ca.pem',
      '-CAkey',
      'ca.key',
      '-set_serial',
      '1',
      '-days',
      '365',
      '-extfile',
      'extensions',
      '-out',
      'hub.pem'
    );
    return {
      ca: await read('ca.pem'),
      key: await read('hub.key'),
      cert: await read('hub.pem'),
      signer: await read('ca.key'),
    };
  });
}
type Authority = Awaited<ReturnType<typeof authority>>;
async function issue(root: Authority, node: string, spki: string) {
  if (!/^[0-9a-f]{24}$/.test(node)) throw new Error('Invalid node');
  const pub = createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' });
  if (
    pub.asymmetricKeyType !== 'ec' ||
    pub.asymmetricKeyDetails?.namedCurve !== 'prime256v1' ||
    pub.export({ format: 'der', type: 'spki' }).toString('base64') !== spki
  )
    throw new Error('Invalid node public key');
  return scratch(async (dir, openssl) => {
    const write = (file: string, data: string | Buffer) =>
      writeFile(path.join(dir, file), data, { mode: 0o600 });
    await write('ca.pem', root.ca);
    await write('ca.key', root.signer);
    await write('node.pub', pub.export({ format: 'pem', type: 'spki' }));
    await write(
      'extensions',
      'basicConstraints=critical,CA:FALSE\nextendedKeyUsage=clientAuth\nkeyUsage=critical,digitalSignature'
    );
    await openssl(
      'x509',
      '-new',
      '-force_pubkey',
      'node.pub',
      '-subj',
      '/CN=' + node,
      '-CA',
      'ca.pem',
      '-CAkey',
      'ca.key',
      '-set_serial',
      '0x' + randomBytes(16).toString('hex'),
      '-days',
      '30',
      '-extfile',
      'extensions',
      '-out',
      'node.pem'
    );
    const cert = await readFile(path.join(dir, 'node.pem'), 'utf8');
    return {
      cert,
      ca: root.ca.toString(),
      ticket: randomBytes(32).toString('hex'),
      serial: randomUUID(),
    };
  });
}
type Entry = {
  generation: string;
  publicKey: string;
  grant: TunnelGrant;
  fingerprint: string;
  expires: number;
};
export class ManagedTunnel {
  private sessions = new Map<string, Entry>();
  private ws = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 1024 * 1024,
  });
  private transport?: {
    authority: Authority;
    listener: ReturnType<TunnelHub['listener']>;
    expires: number;
  };
  private starting?: Promise<void>;
  private pending = new Map<string, Promise<TunnelGrant>>();
  constructor(private tunnel: TunnelHub) {}
  private async setup() {
    if (this.transport && this.transport.expires > Date.now() + 31 * day) return;
    if (!this.starting)
      this.starting = authority()
        .then((root) => {
          const listener = this.tunnel.listener(root, (id, fp) => {
            const session = this.sessions.get(id);
            return !!session && session.fingerprint === fp && session.expires > Date.now();
          });
          for (const id of this.sessions.keys()) this.revoke(id);
          this.transport = {
            listener,
            authority: root,
            expires: Date.parse(new X509Certificate(root.cert).validTo),
          };
        })
        .finally(() => {
          this.starting = undefined;
        });
    await this.starting;
  }
  async ready() {
    await this.setup();
  }
  revoke(id: string) {
    this.sessions.delete(id);
    this.pending.delete(id);
    this.tunnel.disconnect(id);
  }
  expiry(id: string) {
    return this.sessions.get(id)?.expires;
  }
  async grant(id: string, generation: string, publicKey: string) {
    await this.setup();
    const prev = this.sessions.get(id);
    if (
      prev &&
      prev.generation === generation &&
      prev.publicKey === publicKey &&
      prev.expires > Date.now() + 7 * day
    )
      return prev.grant;
    const existing = this.pending.get(id);
    if (existing) return existing;
    const job = issue(this.transport!.authority, id, publicKey)
      .then((grant) => {
        if (this.pending.get(id) !== job) throw new Error('Enrollment superseded');
        const cert = new X509Certificate(grant.cert);
        this.sessions.set(id, {
          generation,
          publicKey,
          grant,
          fingerprint: cert.fingerprint256,
          expires: Date.parse(cert.validTo),
        });
        return grant;
      })
      .finally(() => {
        if (this.pending.get(id) === job) this.pending.delete(id);
      });
    this.pending.set(id, job);
    return job;
  }
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const id = req.headers['x-servermon-database-node'];
    const entry = typeof id === 'string' ? this.sessions.get(id) : undefined;
    const listener = this.transport?.listener;
    if (
      !listener ||
      !entry ||
      entry.expires <= Date.now() ||
      req.headers.origin ||
      req.headers.authorization !== 'Bearer ' + entry.grant.ticket ||
      this.ws.clients.size >= 1024
    ) {
      socket.destroy();
      return;
    }
    this.ws.handleUpgrade(req, socket, head, (ws) => {
      const stream = createWebSocketStream(ws);
      stream.on('error', () => ws.terminate());
      listener.emit('connection', stream);
    });
  }
}
