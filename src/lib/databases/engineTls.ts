import { execFile } from 'node:child_process';
import { createPrivateKey, randomBytes, X509Certificate } from 'node:crypto';
import { chmod, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createConnection, isIP, type Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { once } from 'node:events';
import path from 'node:path';
import { promisify } from 'node:util';
import type { EngineInput } from './engine';

const run = promisify(execFile);
const day = 86400000;

function authority(input: { dataPath: string }) {
  return path.join(path.dirname(input.dataPath), 'authority');
}

function server(input: EngineInput) {
  return path.join(path.dirname(input.dataPath), 'server');
}

async function generation(input: EngineInput) {
  const name = await readFile(server(input), 'utf8');
  if (!/^server-[a-zA-Z0-9]{6}$/.test(name))
    throw new Error('Invalid database certificate generation');
  return path.join(path.dirname(input.dataPath), name);
}

export function caPath(input: { dataPath: string }) {
  return path.join(authority(input), 'ca.crt');
}

export function readCa(input: { dataPath: string }) {
  return readFile(caPath(input), 'utf8');
}

function identities(input: EngineInput) {
  const hosts = [...new Set(['localhost', '127.0.0.1', '::1', input.host, input.containerName])];
  for (const host of hosts) {
    if (isIP(host)) continue;
    if (
      !host ||
      host.length > 253 ||
      host.split('.').some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
    ) {
      throw new Error('Invalid database TLS hostname');
    }
  }
  return hosts;
}

async function checkPair(input: EngineInput, directory: string) {
  const ca = new X509Certificate(await readCa(input));
  const leaf = new X509Certificate(await readFile(path.join(directory, 'server.crt')));
  const key = createPrivateKey(await readFile(path.join(directory, 'server.key')));
  if (
    !ca.ca ||
    !leaf.verify(ca.publicKey) ||
    !leaf.checkPrivateKey(key) ||
    Date.parse(leaf.validFrom) > Date.now() ||
    Date.parse(ca.validTo) < Date.now() + 30 * day ||
    identities(input).some(
      (host) =>
        !(isIP(host)
          ? leaf.checkIP(host)
          : leaf.checkHost(host, { subject: 'never', wildcards: false }))
    )
  ) {
    throw new Error('Invalid database TLS identity');
  }
  const expires = Math.min(Date.parse(leaf.validTo), Date.parse(ca.validTo));
  return { expiresAt: new Date(expires).toISOString(), renew: expires < Date.now() + 30 * day };
}

export async function tlsStatus(
  input: EngineInput
): Promise<{ expiresAt?: string; renew: boolean }> {
  if (input.sslMode === 'disable') return { renew: false };
  try {
    return await checkPair(input, await generation(input));
  } catch {
    return { renew: true };
  }
}

async function openssl(...args: string[]) {
  await run('openssl', args, { timeout: 30000 }).catch(() => {
    throw new Error(
      'Failed to generate database TLS material. Check OpenSSL and certificate authority.'
    );
  });
}

async function ensureAuthority(input: EngineInput) {
  const dir = authority(input);
  const exists = await realpath(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (exists) return;
  // Do not silently replace an established trust anchor after storage loss.
  if (await realpath(server(input)).catch(() => undefined))
    throw new Error('Database certificate authority is missing');
  const stage = await mkdtemp(dir + '-');
  try {
    await openssl(
      'req',
      '-new',
      '-x509',
      '-nodes',
      '-newkey',
      'rsa:3072',
      '-sha256',
      '-days',
      '3650',
      '-subj',
      '/CN=ServerMon database CA ' + randomBytes(12).toString('hex'),
      '-addext',
      'basicConstraints=critical,CA:TRUE,pathlen:0',
      '-addext',
      'keyUsage=critical,keyCertSign,cRLSign',
      '-keyout',
      path.join(stage, 'ca.key'),
      '-out',
      path.join(stage, 'ca.crt')
    );
    await chmod(path.join(stage, 'ca.key'), 0o600);
    await chmod(path.join(stage, 'ca.crt'), 0o644);
    await rename(stage, dir);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

// Each container mounts one immutable generation. The previous directory remains
// available to a still-running engine until the replacement passes its probe.
export async function prepareTls(input: EngineInput) {
  const hosts = identities(input);
  const current = server(input);
  await ensureAuthority(input);
  const previous = await generation(input).catch(() => undefined);
  if (previous && !input.renewCertificate && !(await tlsStatus(input)).renew)
    return { directory: previous, rollback: async () => {} };
  const stage = await mkdtemp(current + '-');
  const file = (name: string) => path.join(stage, name);
  try {
    await writeFile(
      file('extensions'),
      [
        'basicConstraints=critical,CA:FALSE',
        'keyUsage=critical,digitalSignature,keyEncipherment',
        'extendedKeyUsage=serverAuth',
        'subjectAltName=' + hosts.map((host) => (isIP(host) ? 'IP:' : 'DNS:') + host).join(','),
      ].join('\n')
    );
    await openssl(
      'req',
      '-new',
      '-nodes',
      '-newkey',
      'rsa:2048',
      '-sha256',
      '-subj',
      '/CN=localhost',
      '-keyout',
      file('server.key'),
      '-out',
      file('server.csr')
    );
    await openssl(
      'x509',
      '-req',
      '-in',
      file('server.csr'),
      '-CA',
      caPath(input),
      '-CAkey',
      path.join(authority(input), 'ca.key'),
      '-set_serial',
      '0x' + randomBytes(16).toString('hex'),
      '-days',
      '365',
      '-sha256',
      '-extfile',
      file('extensions'),
      '-out',
      file('server.crt')
    );
    await chmod(file('server.key'), 0o600);
    await checkPair(input, stage);
    await rm(file('server.csr'));
    await rm(file('extensions'));
    await writeFile(stage + '.next', path.basename(stage), { flag: 'wx', mode: 0o600 });
    await rename(stage + '.next', current);
    return {
      directory: stage,
      rollback: async () => {
        if (!previous || (await generation(input)) !== stage) return;
        await writeFile(stage + '.previous', path.basename(previous), { flag: 'wx', mode: 0o600 });
        await rename(stage + '.previous', current);
      },
    };
  } catch (error) {
    await rm(stage + '.next', { force: true });
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
}

async function receive(socket: Socket, size: number, signal: AbortSignal): Promise<Buffer> {
  for (;;) {
    const data = socket.read(size);
    if (data) return data;
    if (socket.readableEnded || socket.destroyed) throw new Error('Incomplete database handshake');
    await once(socket, 'readable', { signal });
  }
}

// Use the actual published listener. PostgreSQL and MySQL negotiate TLS in
// their native wire protocols before a client sends any authentication data.
export async function verifyListener(input: EngineInput) {
  if (!input.port || input.sslMode === 'disable') return;
  const ca = await readCa(input);
  const expected = new X509Certificate(
    await readFile(path.join(await generation(input), 'server.crt'))
  );
  const socket = createConnection({ host: '127.0.0.1', port: input.port });
  const signal = AbortSignal.timeout(5000);
  try {
    await once(socket, 'connect', { signal });
    if (input.templateId === 'postgres') {
      socket.write(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]));
      if ((await receive(socket, 1, signal))[0] !== 83) throw new Error('TLS unavailable');
    } else if (input.templateId === 'mysql') {
      const header = await receive(socket, 4, signal);
      const size = header.readUIntLE(0, 3);
      if (size < 20 || size > 65535 || (await receive(socket, size, signal))[0] !== 10)
        throw new Error('Invalid MySQL handshake');
      const request = Buffer.alloc(36);
      request.writeUIntLE(32, 0, 3);
      request[3] = 1;
      request.writeUInt32LE(0x0008aa05, 4);
      request.writeUInt32LE(0x1000000, 8);
      request[12] = 45;
      socket.write(request);
    }
    const secure = connectTls({
      socket,
      ca,
      servername: input.containerName,
      minVersion: 'TLSv1.2',
    });
    try {
      await once(secure, 'secureConnect', { signal });
      if (secure.getPeerCertificate().fingerprint256 !== expected.fingerprint256)
        throw new Error('Unexpected certificate');
    } finally {
      secure.destroy();
    }
  } catch {
    throw new Error('Database listener TLS identity check failed');
  } finally {
    socket.destroy();
  }
}
