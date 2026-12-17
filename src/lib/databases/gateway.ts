import { GatewayFirewall, type FirewallState } from './gatewayFirewall';
import { EndpointCertificate, loadCertificate, type CertificateSource } from './publicCertificate';
import { publicEngine, secureDatabaseStream } from './publicTls';
import type { SrvMode, SrvStatus } from '@/modules/databases/connections';
import {
  DiscoveryError,
  DiscoveryConflict,
  discoverySchema,
  discoveryFor,
  syncDns,
  verifyDiscovery,
} from './discovery';
import type { DatabaseTemplateId } from '@/modules/databases/types';
import { hubInventory } from './hubInventory';
import { resolve4, resolve6 } from 'node:dns/promises';
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import { networkInterfaces } from 'node:os';
import { ManagedTunnel } from './managedTunnel';
import { watchManaged } from './managedClient';
import path from 'node:path';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { getDatabasesRoot, getDatabaseTemplate } from './templates';
import {
  type AuthorizeNode,
  type ResolveTarget,
  TunnelHub,
  connectLocal,
  forward,
  resolvedTarget,
  startNode,
  tunnelCredentials,
} from './gatewayTunnel';

const log = createLogger('databases:gateway');
const id = z.string().regex(/^[a-f0-9]{24}$/);
const port = z.number().int().min(1024).max(65535);
const policy = z.object({
  publicEngine: publicEngine.optional(),
  discovery: discoverySchema.optional(),
  id,
  nodeId: z.union([id, z.literal('hub')]),
  host: z
    .hostname()
    .toLowerCase()
    .refine((s) => !net.isIP(s)),
  port,
  manageFirewall: z.boolean().optional(),
  allowAll: z.boolean().optional(),
  cidrs: z.array(z.union([z.cidrv4(), z.cidrv6()])).max(64),
});
type Policy = z.infer<typeof policy>;
type Publish = Omit<Policy, 'port' | 'discovery' | 'publicEngine'> & {
  tlsMode?: 'letsencrypt' | 'private';
  port?: number;
  engine?: DatabaseTemplateId;
  srv?: SrvMode;
};
export type GatewayEndpoint = Omit<Policy, 'discovery' | 'publicEngine'> & {
  tlsMode?: 'letsencrypt' | 'private';
  tlsExpiresAt?: string;
  renewalFailed?: boolean;
  srv?: SrvStatus;
  status: 'listening' | 'offline' | 'blocked' | 'draining';
  firewall?: FirewallState;
  lastExternalConnectionAt?: string;
  checkedAt: string | null;
  connections: number;
};
type ProbeQueue = { active: number; waiting: Array<() => void> };
type Entry = {
  policy: Policy;
  certificate?: EndpointCertificate;
  fingerprint?: string;
  srv?: SrvStatus;
  dnsWrite?: Promise<void>;
  firewallWrite?: Promise<void>;
  firewall?: FirewallState;
  lastExternalConnectionAt?: string;
  verifyingDns?: boolean;
  status: GatewayEndpoint['status'];
  clients: Set<net.Socket>;
  server: net.Server;
  checkedAt: number;
  checking: boolean;
  committed: boolean;
  closing?: Promise<void>;
};
function key({ nodeId, id }: Pick<Policy, 'nodeId' | 'id'>) {
  return nodeId + ':' + id;
}
function address(ip: string) {
  return new net.SocketAddress({ address: ip, family: net.isIPv6(ip) ? 'ipv6' : 'ipv4' }).address;
}

function explicitAddress(bind: string) {
  if (
    !net.isIP(bind) ||
    bind.includes('%') ||
    ['0.0.0.0', '::'].includes(address(bind)) ||
    address(bind).startsWith('::ffff:')
  ) {
    throw new Error('An explicit gateway interface address is required');
  }
  return bind;
}

async function checkDns(host: string, bind: string) {
  function absent(error: NodeJS.ErrnoException) {
    if (error.code === 'ENODATA') return [];
    throw new Error('Could not verify the database DNS records');
  }
  const addresses = (
    await Promise.all([resolve4(host).catch(absent), resolve6(host).catch(absent)])
  ).flat();
  if (!addresses.length || addresses.some((ip) => address(ip) !== address(bind))) {
    throw new Error('All database DNS addresses must match the gateway interface');
  }
}

function sourcePolicy(bind: string, { cidrs, allowAll }: Pick<Policy, 'cidrs' | 'allowAll'>) {
  if (allowAll === true && cidrs.length === 0)
    return (ip: string) => net.isIP(ip) === net.isIP(bind) && !address(ip).startsWith('::ffff:');
  if (allowAll || !cidrs.length)
    throw new DiscoveryError(
      'Choose either a client CIDR list or explicit access for all clients.'
    );
  const allowed = new net.BlockList();
  const family = net.isIPv6(bind) ? 'ipv6' : 'ipv4';
  for (const cidr of cidrs) {
    const [ip, prefix] = cidr.split('/');
    if (!Number(prefix) || net.isIP(ip) !== net.isIP(bind) || address(ip).startsWith('::ffff:')) {
      throw new DiscoveryError('Use non-wildcard source CIDRs matching the gateway address family');
    }
    allowed.addSubnet(ip, Number(prefix), family);
  }
  return (ip: string) => net.isIP(ip) === net.isIP(bind) && allowed.check(ip, family);
}

function describe(entry: Entry): GatewayEndpoint {
  const { id, nodeId, host, port } = entry.policy;
  return {
    id,
    nodeId,
    host,
    port,
    tlsMode: entry.certificate ? 'letsencrypt' : 'private',
    ...(entry.certificate
      ? {
          tlsExpiresAt:
            entry.certificate.active &&
            new Date(entry.certificate.active.identity.expires).toISOString(),
          renewalFailed: entry.certificate.warning,
        }
      : {}),
    srv: entry.srv,
    cidrs: [...entry.policy.cidrs],
    ...(entry.policy.allowAll ? { allowAll: true } : {}),
    status: entry.status,
    ...(entry.firewall ? { firewall: entry.firewall } : {}),
    ...(entry.lastExternalConnectionAt
      ? { lastExternalConnectionAt: entry.lastExternalConnectionAt }
      : {}),
    checkedAt: entry.checkedAt ? new Date(entry.checkedAt).toISOString() : null,
    connections: entry.clients.size,
  };
}

function deny(entry: Entry) {
  if (entry.status !== 'draining') entry.status = 'blocked';
  for (const client of entry.clients) client.destroy();
}

class PortBusy extends DiscoveryError {}
const noPort = 'No available hub port. Choose an explicit port or expand the configured pool.';
function autoPorts(engine: DatabaseTemplateId) {
  const configured = process.env.SERVERMON_DB_PUBLIC_PORTS;
  if (configured !== undefined) {
    const ports = configured.split(',').map((v) => Number(v.trim()));
    if (ports.length > 128 || ports.some((p) => !port.safeParse(p).success))
      throw new DiscoveryError('Check SERVERMON_DB_PUBLIC_PORTS on the hub.');
    return [...new Set(ports)];
  }
  return [
    getDatabaseTemplate(engine).defaultPort,
    ...Array.from({ length: 32 }, (_, i) => 15432 + i),
  ];
}

async function checkDiscovery(entry: Entry) {
  const intent = entry.policy.discovery;
  if (!intent || entry.verifyingDns || entry.closing) return;
  entry.verifyingDns = true;
  try {
    const state = await verifyDiscovery(intent.engine, entry.policy);
    if (!entry.closing && entry.policy.discovery === intent)
      entry.srv = { mode: intent.mode, state, checkedAt: new Date().toISOString() };
  } finally {
    entry.verifyingDns = false;
  }
}

export class DatabaseGateway {
  private pendingDeletes = new Map<string, Policy>();
  private cleaning = new Map<string, Promise<void>>();
  private entries = new Map<string, Entry>();
  // Leave room for application traffic and operator requests in the 64-call tunnel window.
  private probes = new Map<string, ProbeQueue>();
  private file: string;
  private interval: NodeJS.Timeout;

  constructor(
    private bind: string,
    root: string,
    private resolve: ResolveTarget,
    private tunnel: TunnelHub,
    private source: CertificateSource = loadCertificate,
    private firewall = new GatewayFirewall()
  ) {
    explicitAddress(bind);
    this.file = path.join(root, '.gateway.json');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    let records: Policy[] = [];
    try {
      const stored = z
        .object({
          bind: z.literal(bind),
          endpoints: z.array(policy),
          pendingDeletes: z.array(policy).default([]),
        })
        .parse(JSON.parse(readFileSync(this.file, 'utf8')));
      records = stored.endpoints;
      for (const item of stored.pendingDeletes) this.pendingDeletes.set(key(item), item);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    for (const record of records) {
      void this.reserve(record, true).catch(() =>
        log.error('Cannot restore database listener', { port: record.port })
      );
    }
    const retryDeletes = () => {
      for (const name of this.pendingDeletes.keys()) {
        if (!this.entries.has(name))
          void this.cleanup(name).catch(() =>
            log.error('Database endpoint cleanup pending', { name })
          );
      }
    };
    retryDeletes();
    this.interval = setInterval(() => {
      retryDeletes();
      const connected = new Set(this.tunnel.nodes());
      for (const entry of this.entries.values()) {
        if (entry.policy.nodeId !== 'hub' && !connected.has(entry.policy.nodeId)) {
          if (entry.status !== 'draining') {
            deny(entry);
            entry.status = 'offline';
          }
          continue;
        }
        if (Date.now() - entry.checkedAt > 60_000) deny(entry);
        if (entry.committed && entry.server.listening && !entry.checking && !entry.closing) {
          void this.verify(entry).catch(() => deny(entry));
        }
      }
    }, 20_000);
    this.interval.unref();
  }

  private save() {
    const temp = this.file + '.' + randomUUID();
    const endpoints = [...this.entries.values()].filter((e) => e.committed).map((e) => e.policy);
    writeFileSync(
      temp,
      JSON.stringify({
        bind: this.bind,
        endpoints,
        pendingDeletes: [...this.pendingDeletes.values()],
      }),
      {
        mode: 0o600,
        flag: 'wx',
        flush: true,
      }
    );
    renameSync(temp, this.file);
    const directory = openSync(path.dirname(this.file), 'r');
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
  }

  list() {
    return [...this.entries.values()].map(describe);
  }

  disconnect(nodeId: string) {
    for (const entry of this.entries.values()) {
      if (entry.policy.nodeId === nodeId && entry.status !== 'draining') {
        deny(entry);
        entry.status = 'offline';
      }
    }
  }

  private async verify(entry: Entry) {
    const { nodeId, host, id } = entry.policy;
    entry.checking = true;
    const queue: ProbeQueue = this.probes.get(nodeId) ?? { active: 0, waiting: [] };
    this.probes.set(nodeId, queue);
    if (queue.active >= 16) await new Promise<void>((resolve) => queue.waiting.push(resolve));
    else queue.active++;
    try {
      if (!entry.server.listening || entry.closing) throw new Error('Database listener closed');
      await checkDns(host, this.bind);
      const engine = entry.policy.publicEngine;
      let probe: unknown;
      if (nodeId === 'hub') {
        const record = await resolvedTarget(this.resolve, entry.policy);
        if (record.port === entry.policy.port) throw new Error('Gateway would forward to itself');
        if (engine && (!record.ca || record.engine !== engine))
          throw new DiscoveryError('Database TLS identity is unavailable.');
      } else {
        probe = await this.tunnel.call(nodeId, {
          type: 'probe',
          id,
          host,
          ...(engine ? { engine } : {}),
        });
        if (engine ? typeof probe !== 'string' : probe !== true)
          throw new DiscoveryError('Update the database host to support public TLS.');
      }
      if (entry.certificate && engine) {
        const { identity, pair } = await entry.certificate.get();
        if (entry.closing || this.entries.get(key(entry.policy)) !== entry)
          throw new Error('Listener closed');
        // The first ACME challenge can take longer than a health check.
        // Check DNS and the local target again before exposing the listener.
        if (!entry.fingerprint) {
          await checkDns(host, this.bind);
          if (nodeId === 'hub') {
            const current = await resolvedTarget(this.resolve, entry.policy);
            if (!current.ca || current.engine !== engine || current.port === entry.policy.port)
              throw new DiscoveryError('Database changed while issuing the certificate.');
          }
          if (entry.closing || this.entries.get(key(entry.policy)) !== entry)
            throw new Error('Listener closed');
        }
        if (nodeId !== 'hub' && probe !== identity.fingerprint) {
          const installed = await this.tunnel.call(nodeId, {
            type: 'probe',
            id,
            host,
            engine,
            pair,
          });
          if (installed !== identity.fingerprint)
            throw new DiscoveryError('Database host rejected the public certificate.');
        }
        entry.fingerprint = identity.fingerprint;
      }
      if (
        !entry.server.listening ||
        entry.closing ||
        this.entries.get(key(entry.policy)) !== entry
      ) {
        throw new Error('Database listener closed');
      }
      entry.checkedAt = Date.now();
      entry.status = 'listening';
      if (entry.committed && !entry.dnsWrite) void checkDiscovery(entry);
      if (entry.committed && entry.policy.manageFirewall && !entry.firewallWrite) {
        const previous = entry.firewall;
        const state = await this.firewall.inspect(this.bind, entry.policy, true);
        if (!entry.firewallWrite && previous === entry.firewall) entry.firewall = state;
      }
    } finally {
      entry.checking = false;
      const next = queue.waiting.shift();
      if (next) next();
      else if (--queue.active === 0) this.probes.delete(nodeId);
    }
  }

  private async attach(entry: Entry, client: net.Socket) {
    const { nodeId, id, host } = entry.policy;
    const engine = entry.policy.publicEngine;
    let backend: unknown;
    try {
      if (
        engine &&
        (!entry.fingerprint ||
          !entry.certificate?.active ||
          Date.now() >= entry.certificate.active.identity.expires)
      )
        throw new Error('Invalid endpoint identity');
      if (nodeId === 'hub') {
        const record = await resolvedTarget(this.resolve, entry.policy);
        if (record.port === entry.policy.port) throw new Error('Invalid backend');
        const socket = await connectLocal(record.port);
        backend = socket;
        if (engine) {
          if (!record.ca || engine !== record.engine) throw new Error('Missing engine identity');
          const secure = await secureDatabaseStream(
            client,
            socket,
            engine,
            entry.certificate!.active!.identity,
            record.ca
          );
          if (entry.status !== 'listening' || !entry.committed) secure.client.destroy();
          forward(secure.client, secure.backend);
          return;
        }
      } else {
        backend = await this.tunnel.call(
          nodeId,
          engine
            ? { type: 'tls-stream', id, host, engine, fingerprint: entry.fingerprint! }
            : { type: 'stream', id, host }
        );
      }
      if (!(backend instanceof net.Socket)) throw new Error('Invalid database stream');
      if (entry.status !== 'listening' || !entry.committed) client.destroy();
      forward(client, backend);
    } catch {
      if (backend instanceof net.Socket) backend.destroy();
      client.destroy();
    }
  }

  private cleanup(name: string): Promise<void> {
    const pending = this.pendingDeletes.get(name);
    if (!pending) return Promise.resolve();
    const active = this.cleaning.get(name);
    if (active) return active;
    const task = (async () => {
      const cleanup = await Promise.allSettled([
        pending.manageFirewall && this.firewall.close(this.bind, pending),
        pending.discovery?.mode === 'cloudflare' && syncDns(pending.discovery, pending, true),
      ]);
      for (const result of cleanup) if (result.status === 'rejected') throw result.reason;
    })()
      .then(() => {
        this.pendingDeletes.delete(name);
        try {
          this.save();
        } catch (e) {
          this.pendingDeletes.set(name, pending);
          throw e;
        }
      })
      .finally(() => this.cleaning.delete(name));
    this.cleaning.set(name, task);
    return task;
  }

  async openFirewall(nodeId: string, id: string, port: number, cidrs: string[], allowAll = false) {
    const entry = this.entries.get(key({ nodeId, id }));
    if (
      !entry?.committed ||
      entry.closing ||
      entry.status !== 'listening' ||
      entry.firewallWrite ||
      Date.now() - entry.checkedAt > 60_000
    )
      throw new DiscoveryError(
        'A listening endpoint with no pending firewall changes is required.'
      );
    const spec = entry.policy;
    if (
      spec.port !== port ||
      !!spec.allowAll !== allowAll ||
      [...spec.cidrs].sort().join(',') !== [...cidrs].sort().join(',')
    )
      throw new DiscoveryError(
        'The endpoint port or allowed clients changed. Refresh the endpoint and retry.'
      );
    await this.checkFirewall(entry);
    if (entry.firewallWrite) throw new DiscoveryError('A firewall update is already in progress.');
    // Save cleanup responsibility before touching the firewall, including
    // when adopting an existing listener. A restart never reopens removed rules.
    spec.manageFirewall = true;
    this.save();
    await this.applyFirewall(entry);
    return describe(entry);
  }

  private async checkFirewall(entry: Entry) {
    if ((await this.firewall.inspect(this.bind, entry.policy)) === 'unavailable')
      throw new DiscoveryError(
        'UFW must be active and accessible on the hub. Choose manual firewall management if you use another firewall.'
      );
    if (entry.closing || !entry.server.listening || this.entries.get(key(entry.policy)) !== entry)
      throw new DiscoveryError('Endpoint closed during the firewall check.');
  }

  private async applyFirewall(entry: Entry) {
    entry.firewallWrite = this.firewall.open(this.bind, entry.policy);
    try {
      await entry.firewallWrite;
      entry.firewall = 'managed';
      if (
        entry.closing ||
        entry.status !== 'listening' ||
        this.entries.get(key(entry.policy)) !== entry
      )
        throw new DiscoveryError('Endpoint unavailable during firewall setup.');
    } catch (error) {
      entry.firewall = 'missing';
      throw error;
    } finally {
      entry.firewallWrite = undefined;
    }
  }

  async configureSrv(nodeId: string, id: string, engine: DatabaseTemplateId, mode: SrvMode) {
    const entry = this.entries.get(key({ nodeId, id }));
    if (!entry?.committed || entry.closing || entry.status !== 'listening' || entry.dnsWrite)
      throw new DiscoveryError('A listening endpoint with no pending DNS changes is required.');
    const spec = entry.policy;
    const previous = spec.discovery;
    const previousStatus = entry.srv;
    if (previous?.mode === 'cloudflare' && mode !== 'cloudflare')
      throw new DiscoveryError('Revoke the managed endpoint before switching to manual DNS.');
    if (
      [...this.entries.values()].some(
        (e) => e !== entry && e.policy.host === spec.host && e.policy.discovery?.engine === engine
      )
    )
      throw new DiscoveryError('This SRV name is already reserved on the hub.');
    const intent = previous?.mode === mode ? previous : discoveryFor(engine, spec.host, mode);
    spec.discovery = intent;
    try {
      this.save();
    } catch (e) {
      spec.discovery = previous;
      throw e;
    }
    entry.srv = { mode, state: 'pending' };
    entry.dnsWrite = syncDns(intent, spec);
    try {
      await entry.dnsWrite;
      await checkDiscovery(entry);
      if (entry.closing) throw new DiscoveryError('Endpoint revoked during DNS configuration.');
      return describe(entry);
    } catch (e) {
      if (e instanceof DiscoveryConflict && previous !== intent && !entry.closing) {
        spec.discovery = previous;
        entry.srv = previousStatus;
        this.save();
      } else {
        entry.srv = { mode, state: 'unavailable' };
      }
      throw e;
    } finally {
      entry.dnsWrite = undefined;
    }
  }

  private reserved(port: number) {
    return (
      [...this.entries.values()].some((entry) => entry.policy.port === port) ||
      [...this.pendingDeletes.values()].some((item) => item.manageFirewall && item.port === port)
    );
  }

  private listenOptions(port: number) {
    return { host: this.bind, port, exclusive: true, ipv6Only: true };
  }

  async checkPort(engine: DatabaseTemplateId, requested?: number, localPort?: number) {
    const candidates = requested === undefined ? autoPorts(engine) : [port.parse(requested)];
    for (const candidate of candidates) {
      if (candidate === localPort || this.reserved(candidate)) continue;
      // Bind the exact listener interface, then release it without forwarding any connections.
      const available = await new Promise<boolean>((resolve, reject) => {
        const probe = net.createServer({ pauseOnConnect: true }, (socket) => socket.destroy());
        probe.once('error', (err: NodeJS.ErrnoException) => {
          if (err.code === 'EADDRINUSE') resolve(false);
          else reject(new DiscoveryError('Could not check the hub interface or port.'));
        });
        probe.listen(this.listenOptions(candidate), () => probe.close(() => resolve(true)));
      });
      if (available && !this.reserved(candidate)) return { port: candidate, available: true };
    }
    if (requested !== undefined) return { port: requested, available: false };
    throw new DiscoveryError(noPort);
  }

  async preflight(
    input: Omit<Publish, 'id' | 'engine'> & { engine: DatabaseTemplateId },
    localPort?: number
  ) {
    sourcePolicy(this.bind, input);
    if (input.srv) discoveryFor(input.engine, input.host, input.srv);
    try {
      await checkDns(input.host, this.bind);
    } catch {
      throw new DiscoveryError(
        'Point the endpoint DNS name at the hub gateway address before creating this database.'
      );
    }
    if (input.manageFirewall) await this.firewall.requireActive();
    const result = await this.checkPort(input.engine, input.port, localPort);
    if (!result.available)
      throw new DiscoveryError('Hub TCP port is unavailable. Choose another port.');
  }

  async publish(input: Publish, localPort?: number) {
    const { engine, srv, tlsMode, port: requested, ...base } = input;
    if (!engine && (!requested || srv || tlsMode === 'letsencrypt'))
      throw new DiscoveryError('Missing database engine.');
    const discovery = srv && engine ? discoveryFor(engine, input.host, srv) : undefined;
    for (const candidate of requested ? [requested] : autoPorts(engine!)) {
      if (candidate === localPort) {
        if (requested) throw new PortBusy('Choose a different port from the local database.');
        continue;
      }
      try {
        return await this.reserve({
          ...base,
          port: candidate,
          discovery,
          publicEngine: tlsMode === 'letsencrypt' ? engine : undefined,
        });
      } catch (e) {
        if (!requested && e instanceof PortBusy) continue;
        throw e;
      }
    }
    throw new DiscoveryError(noPort);
  }

  async reserve(input: Policy, restore = false): Promise<GatewayEndpoint> {
    const spec = policy.parse(input);
    const allowed = sourcePolicy(this.bind, spec);
    const name = key(spec);
    if (
      this.pendingDeletes.has(name) ||
      [...this.pendingDeletes.values()].some((e) => e.host === spec.host)
    )
      throw new DiscoveryError('Endpoint cleanup is still pending.');
    if (this.reserved(spec.port)) throw new PortBusy('Database port already reserved');
    if (this.entries.has(name)) {
      throw new Error('Database endpoint or port already reserved');
    }
    if (
      spec.discovery &&
      [...this.entries.values()].some(
        (e) => e.policy.host === spec.host && e.policy.discovery?.engine === spec.discovery?.engine
      )
    )
      throw new DiscoveryError('This SRV name is already reserved on the hub.');
    const server = net.createServer({ pauseOnConnect: true });
    const entry: Entry = {
      policy: spec,
      certificate: spec.publicEngine ? new EndpointCertificate(spec, this.source) : undefined,
      srv: spec.discovery ? { mode: spec.discovery.mode, state: 'pending' } : undefined,
      status: 'blocked',
      clients: new Set(),
      checkedAt: 0,
      checking: false,
      committed: restore,
      server,
    };
    this.entries.set(name, entry);
    server.maxConnections = 128;
    server.on('connection', (client) => {
      const source = client.remoteAddress;
      client.on('error', () => client.destroy());
      if (
        !entry.committed ||
        entry.status !== 'listening' ||
        Date.now() - entry.checkedAt > 60_000 ||
        !source ||
        !allowed(source)
      ) {
        client.destroy();
        return;
      }
      // A local probe cannot establish that the hub's ingress is reachable.
      if (address(source) !== address(this.bind) && !source.startsWith('127.') && source !== '::1')
        entry.lastExternalConnectionAt = new Date().toISOString();
      entry.clients.add(client);
      client.setTimeout(20_000, () => client.destroy());
      client.once('close', () => entry.clients.delete(client));
      log.info('Database connection allowed', { nodeId: spec.nodeId, id: spec.id, source });
      void this.attach(entry, client);
    });
    server.on('error', () => deny(entry));
    try {
      await new Promise<void>((resolve, reject) => {
        const failed = (err?: NodeJS.ErrnoException) =>
          reject(
            err?.code === 'EADDRINUSE'
              ? new PortBusy('Database gateway port unavailable')
              : new Error('Database gateway address or port unavailable')
          );
        server.once('error', failed);
        server.once('close', failed);
        server.listen(this.listenOptions(spec.port), () => {
          server.off('error', failed);
          server.off('close', failed);
          if (entry.closing || this.entries.get(name) !== entry) {
            server.close();
            reject(new Error('Database endpoint revoked during startup'));
            return;
          }
          resolve();
        });
      });
      await this.verify(entry);
      if (!restore) {
        if (spec.manageFirewall) await this.checkFirewall(entry);
        // Journal cleanup before either external change. Crashes during
        // publication must not leave orphaned UFW rules or DNS records.
        if (spec.manageFirewall || spec.discovery?.mode === 'cloudflare') {
          this.pendingDeletes.set(name, spec);
          this.save();
        }
        if (spec.discovery) {
          if (spec.discovery.mode === 'cloudflare') {
            entry.dnsWrite = syncDns(spec.discovery, spec);
            try {
              await entry.dnsWrite;
            } finally {
              entry.dnsWrite = undefined;
            }
          }
          await checkDiscovery(entry);
          if (entry.closing || this.entries.get(name) !== entry || entry.status !== 'listening')
            throw new DiscoveryError('Endpoint unavailable during DNS configuration.');
        }
        if (spec.manageFirewall) await this.applyFirewall(entry);
        this.pendingDeletes.delete(name);
        entry.committed = true;
        this.save();
      }
      return describe(entry);
    } catch (error) {
      deny(entry);
      if (!restore && !entry.closing && this.entries.get(name) === entry) {
        server.close();
        // The rename may already have committed the endpoint before directory fsync failed.
        // Retain a blocked reservation for explicit revocation if rollback cannot be confirmed.
        if (entry.committed) {
          entry.committed = false;
          if (spec.manageFirewall || spec.discovery?.mode === 'cloudflare')
            this.pendingDeletes.set(name, spec);
          try {
            this.save();
          } catch {
            log.error(
              'Cannot confirm publication rollback. Revoke before restarting the gateway.',
              { nodeId: spec.nodeId, id: spec.id, port: spec.port }
            );
            throw new Error(
              'Publication rollback unconfirmed. Repair storage and revoke before restart.'
            );
          }
        }
        this.entries.delete(name);
        if (this.pendingDeletes.has(name))
          await this.cleanup(name).catch(() => {
            throw new DiscoveryError(
              'Publication failed. Endpoint cleanup is pending and will retry automatically.'
            );
          });
      }
      throw error;
    }
  }

  async revoke(nodeId: string, id: string, drainMs = 0) {
    const name = key({ nodeId, id });
    const entry = this.entries.get(name);
    if (!entry) return this.cleanup(name);
    if (entry.closing) {
      if (!drainMs) deny(entry);
      return entry.closing;
    }
    if (entry.policy.manageFirewall || entry.policy.discovery?.mode === 'cloudflare')
      this.pendingDeletes.set(name, entry.policy);
    entry.status = 'draining';
    entry.committed = false;
    const closed = new Promise<void>((resolve) => entry.server.close(() => resolve()));
    if (!drainMs) deny(entry);
    const timer = setTimeout(() => deny(entry), Math.min(drainMs, 30_000));
    entry.closing = closed.then(async () => {
      clearTimeout(timer);
      if (!saved) {
        entry.closing = undefined;
        throw new Error('Listener stopped but could not persist revocation. Retry before restart.');
      }
      await entry.dnsWrite?.catch(() => {});
      await entry.firewallWrite?.catch(() => {});
      if (this.entries.get(name) === entry) this.entries.delete(name);
      try {
        await this.cleanup(name);
      } catch {
        throw new DiscoveryError(
          'Listener stopped. Endpoint cleanup is pending and will retry automatically.'
        );
      }
    });
    // Remove durable intent before waiting for existing sessions to drain.
    let saved = false;
    try {
      this.save();
      saved = true;
    } catch {
      deny(entry);
    }
    return entry.closing;
  }

  shutdown() {
    clearInterval(this.interval);
    for (const entry of this.entries.values()) {
      deny(entry);
      entry.server.close();
    }
    this.entries.clear();
  }
}

type Network = {
  gateway?: DatabaseGateway;
  tunnel?: TunnelHub;
  hosting?: ManagedTunnel;
  resolve?: ResolveTarget;
  bind?: string;
};
const runtime = globalThis as typeof globalThis & {
  databaseNetwork?: Network;
};

export function startGateway(
  handle: (operation: unknown) => Promise<unknown>,
  resolve: ResolveTarget,
  authorize: AuthorizeNode = async () => false
): void {
  if (runtime.databaseNetwork) return;
  const state: Network = (runtime.databaseNetwork = {});
  const {
    SERVERMON_DB_NODE_ID: nodeId,
    SERVERMON_DB_GATEWAY_BIND: bind,
    SERVERMON_DB_TUNNEL_PORT: tunnelPort,
  } = process.env;
  try {
    if (nodeId) {
      if (process.env.SERVERMON_DB_MANAGED_CONNECTION) {
        watchManaged(nodeId, process.env.SERVERMON_DB_MANAGED_CONNECTION, handle, resolve);
        return;
      }
      startNode(
        nodeId,
        process.env.SERVERMON_DB_TUNNEL_HOST || '',
        port.parse(Number(tunnelPort)),
        tunnelCredentials(),
        handle,
        resolve
      );
      return;
    }
    const tunnel = (state.tunnel = new TunnelHub(
      authorize,
      (node) => state.gateway?.disconnect(node),
      (node) => hubInventory(node, state.gateway?.list() ?? [])
    ));
    state.resolve = resolve;
    state.hosting = new ManagedTunnel(tunnel);
    if (tunnelPort)
      tunnel.listen(
        explicitAddress(process.env.SERVERMON_DB_TUNNEL_BIND || '127.0.0.1'),
        port.parse(Number(tunnelPort)),
        tunnelCredentials()
      );
    let active = bind;
    if (!active) {
      try {
        active = readFileSync(path.join(getDatabasesRoot(), '.hosting-bind'), 'utf8').trim();
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    if (active) {
      state.gateway = new DatabaseGateway(active, getDatabasesRoot(), resolve, tunnel);
      state.bind = active;
    }
  } catch {
    log.error(
      'Invalid database gateway configuration. Check binding, state and certificate files.'
    );
  }
}
export function managedHosting() {
  return runtime.databaseNetwork?.hosting;
}
export function hostingBind() {
  return runtime.databaseNetwork?.bind;
}
export function hostingInterfaces() {
  return [
    ...new Set(
      Object.values(networkInterfaces()).flatMap((entries) =>
        (entries ?? [])
          .filter(
            (iface) =>
              !iface.internal && !iface.address.includes('%') && !iface.address.startsWith('fe80:')
          )
          .map((iface) => iface.address)
      )
    ),
  ];
}
export function configureHostingBind(bind: string) {
  const state = runtime.databaseNetwork;
  if (state?.bind === bind) return;
  if (
    !state?.resolve ||
    !state.tunnel ||
    state.gateway ||
    process.env.SERVERMON_DB_GATEWAY_BIND ||
    !hostingInterfaces().includes(bind)
  )
    throw new Error('Unavailable interface');
  const root = getDatabasesRoot();
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = path.join(root, '.hosting-bind');
  writeFileSync(file, explicitAddress(bind), { flag: 'wx', mode: 0o600, flush: true });
  state.gateway = new DatabaseGateway(bind, root, state.resolve, state.tunnel);
  state.bind = bind;
}
export function gatewayEnabled() {
  return !!runtime.databaseNetwork?.gateway;
}
export function connectedNodes() {
  return runtime.databaseNetwork?.tunnel?.nodes() ?? [];
}
export async function remoteDatabase(nodeId: string, op: unknown): Promise<unknown> {
  const tunnel = runtime.databaseNetwork?.tunnel;
  if (!tunnel) throw new Error('Database tunnel unavailable');
  return tunnel.call(nodeId, { type: 'operation', value: op });
}
export function listEndpoints() {
  return runtime.databaseNetwork?.gateway?.list() ?? [];
}
export async function openEndpointFirewall(
  nodeId: string,
  id: string,
  port: number,
  cidrs: string[],
  allowAll?: boolean
) {
  const gateway = runtime.databaseNetwork?.gateway;
  if (!gateway) throw new Error('Database gateway disabled');
  return gateway.openFirewall(nodeId, id, port, cidrs, allowAll);
}
export async function configureEndpointSrv(
  nodeId: string,
  id: string,
  engine: DatabaseTemplateId,
  mode: SrvMode
) {
  const gateway = runtime.databaseNetwork?.gateway;
  if (!gateway) throw new Error('Database gateway disabled');
  return gateway.configureSrv(nodeId, id, engine, mode);
}
export async function checkGatewayPort(
  engine: DatabaseTemplateId,
  requested?: number,
  localPort?: number
) {
  const gateway = runtime.databaseNetwork?.gateway;
  if (!gateway) throw new Error('Database gateway disabled');
  return gateway.checkPort(engine, requested, localPort);
}
export async function preflightEndpoint(
  input: Parameters<DatabaseGateway['preflight']>[0],
  localPort?: number
) {
  const gateway = runtime.databaseNetwork?.gateway;
  if (!gateway) throw new DiscoveryError('Configure the database gateway on the hub first.');
  return gateway.preflight(input, localPort);
}
export async function publishEndpoint(input: Publish, localPort?: number) {
  const gateway = runtime.databaseNetwork?.gateway;
  if (!gateway) throw new Error('Database gateway disabled');
  return gateway.publish(input, localPort);
}
export async function revokeEndpoint(nodeId: string, id: string, drainMs = 0) {
  const gateway = runtime.databaseNetwork?.gateway;
  if (!gateway) throw new Error('Database gateway disabled');
  return gateway.revoke(nodeId, id, drainMs);
}
