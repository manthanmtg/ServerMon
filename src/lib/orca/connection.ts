import { randomBytes, createHash } from 'node:crypto';
import type { Config } from './config';

type Runtime = { start: (c: Config) => Promise<void>; key: string };
const shared = process as NodeJS.Process & { orcaGateway?: Runtime };
export function registerGateway(start: Runtime['start']) {
  shared.orcaGateway = { start, key: randomBytes(32).toString('hex') };
}
export async function ensureGateway(c: Config) {
  if (!shared.orcaGateway) throw new Error('Gateway missing');
  return shared.orcaGateway.start(c);
}
export function proof(nonce: string) {
  const key = shared.orcaGateway?.key;
  if (!key) throw new Error('Gateway missing');
  return createHash('sha256')
    .update(key + nonce)
    .digest('hex');
}
export function challenge() {
  const nonce = randomBytes(24).toString('hex');
  return { nonce, expected: proof(nonce) };
}
