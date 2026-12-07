import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import connectDB from '@/lib/db';
import CliToken, { type CliTokenEntry } from '@/models/CliToken';
import {
  cliPermissionSet,
  type ChangeCliTokenInput,
  type CliPermission,
  type CliTokenMetadata,
  type CreateCliTokenInput,
} from './token-settings';

function storedPermissions(permissions: unknown): CliPermission[] {
  if (permissions === undefined) return ['read'];
  const parsed = cliPermissionSet.safeParse(permissions);
  return parsed.success ? parsed.data : [];
}

function environmentCredential() {
  const digest = process.env.SERVERMON_CLI_TOKEN_SHA256;
  const expires = Date.parse(process.env.SERVERMON_CLI_TOKEN_EXPIRES_AT ?? '');
  if (!digest || !/^[a-f0-9]{64}$/i.test(digest) || !Number.isFinite(expires)) return null;
  return {
    digest,
    expires,
    scriptRunnerRead: process.env.SERVERMON_CLI_SCRIPT_RUNNER_READ === 'true',
  };
}

export function environmentCliTokenStatus() {
  const config = environmentCredential();
  if (!config) return null;
  return {
    expiresAt: new Date(config.expires).toISOString(),
    status: config.expires > Date.now() ? 'active' : 'expired',
    scriptRunnerRead: config.scriptRunnerRead,
  };
}

function hashToken(token: string) {
  return createHash('sha256').update(token).digest();
}

export async function verifyCliToken(token: string) {
  const digest = hashToken(token);
  const now = new Date();
  const config = environmentCredential();
  if (
    config &&
    config.expires > now.getTime() &&
    timingSafeEqual(digest, Buffer.from(config.digest, 'hex'))
  ) {
    return {
      scope: 'read',
      permissions: ['read'] satisfies CliPermission[],
      expiresAt: new Date(config.expires).toISOString(),
      scriptRunnerRead: config.scriptRunnerRead,
    };
  }

  await connectDB();
  const managed = await CliToken.findOne({
    digest: digest.toString('hex'),
    expiresAt: { $gt: now },
    revokedAt: null,
  })
    .select('name expiresAt permissions scriptRunnerRead')
    .read('primary')
    .lean();
  if (!managed) return null;
  const permissions = storedPermissions(managed.permissions);
  if (!permissions.length) return null;
  return {
    scope: permissions.join(' '),
    permissions,
    tokenName: managed.name,
    expiresAt: managed.expiresAt.toISOString(),
    scriptRunnerRead: permissions.includes('read') && managed.scriptRunnerRead === true,
  };
}

function metadata(row: CliTokenEntry): CliTokenMetadata {
  const permissions = storedPermissions(row.permissions);
  return {
    id: row._id,
    name: row.name,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lifetimeDays: row.lifetimeDays,
    permissions,
    scriptRunnerRead: permissions.includes('read') && row.scriptRunnerRead === true,
    status: row.revokedAt
      ? 'revoked'
      : row.expiresAt.getTime() <= Date.now()
        ? 'expired'
        : 'active',
  };
}

function credential(lifetimeDays: number) {
  const token = 'servermon_pat_' + randomBytes(32).toString('base64url');
  const now = new Date();
  return {
    token,
    update: {
      digest: hashToken(token).toString('hex'),
      revision: randomUUID(),
      expiresAt: new Date(now.getTime() + lifetimeDays * 86_400_000),
    },
  };
}

export async function listManagedCliTokens() {
  const rows = await CliToken.find().sort({ createdAt: -1 }).read('primary').lean();
  return rows.map(metadata);
}

export async function createManagedCliToken({
  name,
  lifetimeDays,
  permissions = ['read'],
  scriptRunnerRead = false,
}: CreateCliTokenInput) {
  const { token, update } = credential(lifetimeDays);
  const record = await CliToken.create({
    _id: name.toLowerCase(),
    name,
    lifetimeDays,
    permissions,
    scriptRunnerRead,
    createdAt: new Date(),
    ...update,
  });
  return { token, metadata: metadata(record) };
}

export async function changeManagedCliToken({ action, id, revision }: ChangeCliTokenInput) {
  const filter = { _id: id, revision };
  if (action === 'remove') {
    const result = await CliToken.deleteOne({
      ...filter,
      $or: [{ revokedAt: { $ne: null } }, { expiresAt: { $lte: new Date() } }],
    });
    return result.deletedCount ? { removed: id } : null;
  }

  const usable = { ...filter, revokedAt: null };
  if (action === 'revoke') {
    const record = await CliToken.findOneAndUpdate(
      usable,
      { $set: { revokedAt: new Date(), revision: randomUUID() }, $unset: { digest: 1 } },
      { returnDocument: 'after' }
    ).lean();
    return record ? { metadata: metadata(record) } : null;
  }

  const existing = await CliToken.findOne(usable).select('lifetimeDays').read('primary').lean();
  if (!existing) return null;
  const { token, update } = credential(existing.lifetimeDays);
  const record = await CliToken.findOneAndUpdate(
    usable,
    { $set: update },
    { returnDocument: 'after' }
  ).lean();
  return record ? { token, metadata: metadata(record) } : null;
}
