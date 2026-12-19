import { createHash, randomBytes } from 'node:crypto';
import connectDB from '../db';
import CliTerminalTicket from '../../models/CliTerminalTicket';
import CliToken from '../../models/CliToken';
import Node from '../../models/Node';
import { CliError } from './contract';
import { terminalTicket } from './terminal-protocol';

function digest(ticket: string) {
  return createHash('sha256').update(ticket).digest('hex');
}

export interface TerminalGrant {
  tokenName: string;
  revision: string;
  nodeId?: string | null;
}

export async function issueTerminalTicket(tokenName: string, revision: string, node?: string) {
  let nodeId: string | undefined;
  if (node !== undefined) {
    const target = await Node.findOne(/^[a-f0-9]{24}$/.test(node) ? { _id: node } : { slug: node })
      .select('_id')
      .lean();
    if (!target) throw new CliError('RECORD_NOT_FOUND', 'Unknown Fleet node.');
    nodeId = String(target._id);
  }
  const ticket = randomBytes(32).toString('base64url');
  await CliTerminalTicket.create({
    _id: digest(ticket),
    tokenName,
    revision,
    nodeId,
    expiresAt: new Date(Date.now() + 30000),
  });
  return { ticket };
}

export async function terminalAccess(grant: TerminalGrant) {
  const token = await CliToken.findOne({
    _id: grant.tokenName.toLowerCase(),
    revision: grant.revision,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
    permissions: 'execute',
  })
    .select('expiresAt')
    .read('primary')
    .lean();
  return token?.expiresAt.getTime();
}

export async function redeemTerminalTicket(auth: unknown) {
  const parsed = terminalTicket.safeParse(auth);
  if (!parsed.success) return null;
  await connectDB();
  // TTL deletion is asynchronous. Check expiry as part of the atomic claim.
  const grant = await CliTerminalTicket.findOneAndDelete({
    _id: digest(parsed.data.ticket),
    expiresAt: { $gt: new Date() },
  }).lean();
  if (!grant) return null;
  const expiresAt = await terminalAccess(grant);
  return expiresAt ? { ...grant, expiresAt } : null;
}
