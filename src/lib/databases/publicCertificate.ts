import { execFile } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildCertbotSystemPythonEnv } from '@/lib/certbot-env';
import { createLogger } from '@/lib/logger';
import { material, publicIdentity, type Material } from './publicTls';
import { DiscoveryError } from './discovery';

const log = createLogger('databases:certbot');
const run = promisify(execFile);
type Target = { id: string; nodeId: string; host: string };
export type CertificateSource = (target: Target, renew: boolean) => Promise<Material>;

// Serialize Certbot's global lock across all database listeners.
let issuing = Promise.resolve();
function certbot(args: string[]) {
  const task = issuing.then(async () => {
    await run('certbot', args, {
      env: buildCertbotSystemPythonEnv() ?? process.env,
      timeout: 90000,
      killSignal: 'SIGKILL',
      maxBuffer: 1024 * 1024,
    });
  });
  issuing = task.catch(() => {});
  return task;
}

export const loadCertificate: CertificateSource = async (target, renew) => {
  const { host, id, nodeId } = target;
  const name =
    'servermon-db-' + createHash('sha256').update([nodeId, id, host].join(':')).digest('hex');
  const dir = path.join('/etc/letsencrypt/live', name);
  const options = ['--cert-name', name, '--non-interactive'];
  const read = async () => {
    const [leaf, chain, key] = await Promise.all(
      ['cert.pem', 'chain.pem', 'privkey.pem'].map((file) => readFile(path.join(dir, file), 'utf8'))
    );
    // Verify against system roots before provisioning this dedicated lineage.
    const verify = run(
      'openssl',
      [
        'verify',
        '-purpose',
        'sslserver',
        '-verify_hostname',
        host,
        '-untrusted',
        path.join(dir, 'chain.pem'),
      ],
      { timeout: 5000 }
    );
    verify.child.stdin?.on('error', () => {}).end(leaf);
    await verify;
    return material.parse({ cert: leaf.trim() + '\n' + chain, key });
  };
  // Reuse the same certonly lineage for renewal. Non-interactive 'renew'
  // can sleep for several minutes, beyond a gateway operation's deadline.
  if (!renew) {
    try {
      const current = new X509Certificate(await readFile(path.join(dir, 'cert.pem')));
      if (Date.parse(current.validTo) > Date.now()) return await read();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const email = process.env.FLEET_ACME_EMAIL;
  await certbot([
    'certonly',
    '--nginx',
    ...options,
    '--agree-tos',
    '--keep-until-expiring',
    ...(email ? ['--email', email] : []),
    '-d',
    host,
  ]);
  return read();
};

type Installed = { pair: Material; identity: ReturnType<typeof publicIdentity> };
const hour = 3600000;
export class EndpointCertificate {
  active?: Installed;
  private next = 0;
  private renewAt = 0;
  private refreshing?: Promise<void>;
  warning = false;
  constructor(
    private target: Target,
    private source: CertificateSource
  ) {}
  async get() {
    if (Date.now() >= this.next && !this.refreshing) {
      this.refreshing = this.refresh().finally(() => {
        this.refreshing = undefined;
      });
    }
    // A renewal never stalls the gateway's health checks or existing clients.
    if (!this.active || Date.now() >= this.active.identity.expires) await this.refreshing;
    if (!this.active || Date.now() >= this.active.identity.expires)
      throw new DiscoveryError(
        'Public TLS unavailable. Check Certbot, its Nginx plugin, DNS and inbound HTTP on the hub.'
      );
    return this.active;
  }
  private async refresh() {
    const renew =
      !!this.active &&
      this.active.identity.expires - Date.now() <= 30 * 24 * hour &&
      Date.now() >= this.renewAt;
    try {
      const pair = await this.source(this.target, renew);
      const identity = publicIdentity(this.target.host, pair);
      this.active = { pair, identity };
      this.warning = false;
      if (renew) this.renewAt = Date.now() + 12 * hour;
      this.next =
        Date.now() +
        (identity.expires - Date.now() <= 30 * 24 * hour && !renew && Date.now() >= this.renewAt
          ? 0
          : 5 * 60000);
    } catch {
      this.next = Date.now() + 15 * 60000;
      this.warning = true;
      log.error('Check Certbot and database endpoint certificate on the hub', {
        id: this.target.id,
        host: this.target.host,
      });
    }
  }
}
