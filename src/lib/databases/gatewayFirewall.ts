import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { DiscoveryError } from './discovery';

type Policy = {
  nodeId: string;
  id: string;
  port: number;
  allowAll?: boolean;
  cidrs: string[];
};

export type FirewallState = 'managed' | 'missing' | 'unavailable';
const execute = promisify(execFile);

async function ufw(args: string[]) {
  try {
    const result = await execute('/usr/sbin/ufw', args, {
      timeout: 8000,
      maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C' },
    });
    return result.stdout;
  } catch {
    throw new DiscoveryError(
      'Cannot run UFW on the hub. Check installation and permissions or manage the firewall manually.'
    );
  }
}

// UFW rewrites a shared rules file. Serialize changes across all listeners.
let queue = Promise.resolve();
function exclusive<T>(operation: () => Promise<T>) {
  const result = queue.then(operation);
  queue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

// bind, port and CIDRs have already passed gateway validation. Use a different
// ownership tag for every source, even on endpoints sharing a hostname.
function rules(bind: string, spec: Policy) {
  return [...new Set(spec.allowAll ? ['any'] : spec.cidrs)].map((source) => {
    const hash = createHash('sha256')
      .update(JSON.stringify([spec.nodeId, spec.id, bind, spec.port, source]))
      .digest('hex')
      .slice(0, 24);
    const tag = 'servermon-db-' + hash;
    const args = [
      'allow',
      'from',
      source,
      'to',
      bind,
      'port',
      String(spec.port),
      'proto',
      'tcp',
      'comment',
      tag,
    ];
    return { tag, args };
  });
}

function tagged(output: string, tag: string) {
  return output
    .split('\n')
    .some((line) => line.endsWith(" comment '" + tag + "'") || line.endsWith(' comment ' + tag));
}

export class GatewayFirewall {
  constructor(private run = ufw) {}

  // Health checks arrive in batches. Share a short-lived snapshot across
  // listeners, while every explicit change gets a fresh firewall reading.
  private snapshot?: { at: number; status: Promise<string> };

  async requireActive() {
    if (!(await this.run(['status'])).startsWith('Status: active'))
      throw new DiscoveryError(
        'UFW is inactive on the hub. Choose manual firewall management or enable UFW first.'
      );
  }

  async inspect(bind: string, spec: Policy, background = false): Promise<FirewallState> {
    try {
      if (!background || !this.snapshot || Date.now() - this.snapshot.at > 5000)
        this.snapshot = { at: Date.now(), status: this.run(['status']) };
      const status = await this.snapshot.status;
      if (!status.startsWith('Status: active')) return 'unavailable';
      const comments = new Set(status.split('\n').map((line) => line.split('#')[1]?.trim()));
      return rules(bind, spec).every(({ tag }) => comments.has(tag)) ? 'managed' : 'missing';
    } catch {
      return 'unavailable';
    }
  }

  open(bind: string, spec: Policy) {
    return exclusive(async () => {
      if ((await this.inspect(bind, spec)) === 'unavailable')
        throw new DiscoveryError(
          'UFW must be active and accessible on the hub. Choose manual firewall management if you use another firewall.'
        );
      const added = await this.run(['show', 'added']);
      const created: string[][] = [];
      try {
        for (const { tag, args } of rules(bind, spec)) {
          if (tagged(added, tag)) continue;
          // Plain "allow" can overwrite an existing deny or an administrator's
          // comment. UFW's prepend dry run detects equivalent rules without
          // changing their order. Always append actual rules after existing policy.
          const preview = await this.run(['--dry-run', 'prepend', ...args]);
          if (/existing rule/i.test(preview) || !preview.includes(Buffer.from(tag).toString('hex')))
            throw new DiscoveryError(
              'A matching UFW rule already exists or could not be checked. Review the hub firewall before publishing.'
            );
          created.push(args);
          await this.run(args);
        }
        if ((await this.inspect(bind, spec)) !== 'managed')
          throw new DiscoveryError('Could not verify the new UFW rules on the hub.');
      } catch (error) {
        if (created.length) {
          const current = await this.run(['show', 'added']);
          for (const args of created) {
            if (tagged(current, args[args.length - 1])) await this.run(['delete', ...args]);
          }
        }
        throw error;
      }
    });
  }

  close(bind: string, spec: Policy) {
    return exclusive(async () => {
      const added = await this.run(['show', 'added']);
      for (const { tag, args } of rules(bind, spec)) {
        // Include the comment in delete, so UFW itself checks ownership too.
        if (tagged(added, tag)) await this.run(['delete', ...args]);
      }
      this.snapshot = undefined;
      const remaining = await this.run(['show', 'added']);
      if (rules(bind, spec).some(({ tag }) => tagged(remaining, tag)))
        throw new DiscoveryError('Hub firewall cleanup is still pending.');
    });
  }
}
