import { resolveSrv, resolveTxt } from 'node:dns/promises';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  srvRecord,
  type SrvEngine,
  type SrvMode,
  type SrvStatus,
} from '@/modules/databases/connections';

export class DiscoveryError extends Error {}
// A conflict found before the first write can safely restore the previous mode.
export class DiscoveryConflict extends DiscoveryError {}
export const discoverySchema = z.object({
  engine: z.enum(['mongo', 'postgres']),
  mode: z.enum(['manual', 'cloudflare']),
  owner: z.uuid(),
  zone: z
    .string()
    .regex(/^[a-f0-9]{32}$/i)
    .optional(),
});
export type Discovery = z.infer<typeof discoverySchema>;
type Target = { host: string; port: number };
type RecordData = ReturnType<typeof srvRecord>;

function config(host: string, zone?: string) {
  const {
    SERVERMON_DB_CLOUDFLARE_ZONE_ID: id,
    SERVERMON_DB_CLOUDFLARE_TOKEN: token,
    SERVERMON_DB_DNS_ZONE: domain,
  } = process.env;
  if (
    !id ||
    !/^[a-f0-9]{32}$/i.test(id) ||
    !token ||
    !domain ||
    !z.hostname().safeParse(domain).success ||
    !host.endsWith('.' + domain.toLowerCase()) ||
    (zone && zone !== id)
  )
    throw new DiscoveryError(
      'Configure Cloudflare DNS credentials and a matching database zone on the hub.'
    );
  return { id, token };
}
export function discoveryFor(engine: string, host: string, mode: SrvMode): Discovery {
  if (engine !== 'postgres' && engine !== 'mongo')
    throw new DiscoveryError('SRV discovery requires MongoDB or PostgreSQL.');
  if (
    host.split('.').length < 3 ||
    srvRecord(engine, host, 1).name.length > 253 ||
    host.split('.')[0].length > 59
  )
    throw new DiscoveryError('Use a short database hostname beneath a domain for SRV discovery.');
  return {
    engine,
    mode,
    owner: randomUUID(),
    zone: mode === 'cloudflare' ? config(host).id : undefined,
  };
}

const normalize = (name: string) => name.toLowerCase().replace(/\.$/, '');
function matches(
  r: { name: string; port: number; priority: number; weight: number },
  expected: RecordData
) {
  return (
    normalize(r.name) === expected.target &&
    r.port === expected.port &&
    r.priority === expected.priority &&
    r.weight === expected.weight
  );
}

export async function verifyDiscovery(
  engine: SrvEngine,
  { host, port }: Target
): Promise<SrvStatus['state']> {
  const record = srvRecord(engine, host, port);
  try {
    const records = await resolveSrv(record.name);
    if (!records.length) return 'pending';
    if (records.length !== 1 || !matches(records[0], record)) return 'conflict';
    if (engine === 'mongo') {
      // MongoDB drivers read TXT options at the seed, even when the URI supplies authSource.
      const txt = await resolveTxt(record.seed).catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENODATA' || e.code === 'ENOTFOUND') return [];
        throw e;
      });
      if (txt.length) return 'conflict';
    }
    return 'verified';
  } catch (e) {
    return ['ENODATA', 'ENOTFOUND'].includes((e as NodeJS.ErrnoException).code ?? '')
      ? 'pending'
      : 'unavailable';
  }
}

const cloudRecord = z.object({
  id: z.string().regex(/^[a-f0-9]{32}$/i),
  name: z.string(),
  type: z.string(),
  comment: z.string().nullish(),
  data: z.unknown(),
});
const unavailable = () =>
  new DiscoveryError('Cloudflare DNS request failed. Check the hub zone and DNS edit permission.');
export async function syncDns(discovery: Discovery, target: Target, remove = false) {
  if (discovery.mode !== 'cloudflare') return;
  const { id, token } = config(target.host, discovery.zone);
  const record = srvRecord(discovery.engine, target.host, target.port);
  const comment = 'servermon-db:' + discovery.owner;
  const data = { priority: 0, weight: 0, port: record.port, target: record.target };
  async function request(suffix: string, method = 'GET', body?: unknown) {
    try {
      const response = await fetch(
        'https://api.cloudflare.com/client/v4/zones/' + id + '/dns_records' + suffix,
        {
          method,
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: body ? JSON.stringify(body) : undefined,
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(7000),
        }
      );
      if (!response.ok) throw unavailable();
      return z
        .object({ success: z.literal(true), result: z.unknown() })
        .parse(await response.json()).result;
    } catch {
      throw unavailable();
    }
  }
  const result = z
    .array(cloudRecord)
    .safeParse(await request('?name=' + encodeURIComponent(record.name)));
  if (!result.success) throw unavailable();
  const existing = result.data;
  const owned = existing.filter((r) => r.comment === comment);
  if (!remove && existing.length !== owned.length)
    throw new DiscoveryConflict(
      'The DNS name already has a record. Use manual verification or choose another host.'
    );
  for (const row of owned) {
    const value = z
      .object({ target: z.string(), port: z.number(), priority: z.number(), weight: z.number() })
      .safeParse(row.data);
    if (
      row.type !== 'SRV' ||
      normalize(row.name) !== record.name ||
      !value.success ||
      !matches({ ...value.data, name: value.data.target }, record)
    )
      throw new DiscoveryError('The managed DNS record was edited. Check it before retrying.');
    if (remove) await request('/' + row.id, 'DELETE');
  }
  if (!remove && !existing.length)
    await request('', 'POST', { type: 'SRV', name: record.name, ttl: 60, data, comment });
}
