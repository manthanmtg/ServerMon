import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DatabasePrincipal } from '../databases/auth';
import { CliError } from './contract';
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
  return { digest, expires };
}

export function environmentCliTokenStatus() {
  const config = environmentCredential();
  if (!config) return null;
  return {
    expiresAt: new Date(config.expires).toISOString(),
    status: config.expires > Date.now() ? 'active' : 'expired',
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
      tokenName: undefined,
      principal: undefined,
      permissions: ['read'] satisfies CliPermission[],
      expiresAt: new Date(config.expires).toISOString(),
    };
  }

  await connectDB();
  const managed = await CliToken.findOne({
    digest: digest.toString('hex'),
    expiresAt: { $gt: now },
    revokedAt: null,
  })
    .select('name expiresAt permissions ownerId authTime')
    .read('primary')
    .lean();
  if (!managed) return null;
  const permissions = storedPermissions(managed.permissions);
  if (!permissions.length) return null;
  return {
    scope: permissions.join(' '),
    permissions,
    tokenName: managed.name,
    ...(managed.ownerId && { principal: { id: managed.ownerId, auth_time: managed.authTime } }),
    expiresAt: managed.expiresAt.toISOString(),
  };
}

function metadata(row: CliTokenEntry): CliTokenMetadata {
  const permissions = storedPermissions(row.permissions);
  return {
    id: row._id,
    ...(row.ownerId == null &&
      !row.revokedAt &&
      row.expiresAt.getTime() > Date.now() && { unlinked: true }),
    name: row.name,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lifetimeDays: row.lifetimeDays,
    permissions,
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

export async function createManagedCliToken(
  { name, lifetimeDays, permissions = ['read'] }: CreateCliTokenInput,
  principal?: DatabasePrincipal
) {
  const { token, update } = credential(lifetimeDays);
  const record = await CliToken.create({
    _id: name.toLowerCase(),
    name,
    lifetimeDays,
    permissions,
    createdAt: new Date(),
    ownerId: principal?.id,
    authTime: principal?.auth_time,
    ...update,
  });
  return { token, metadata: metadata(record) };
}

export async function changeManagedCliToken(
  { action, id, revision }: ChangeCliTokenInput,
  principal?: DatabasePrincipal
) {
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

  if (action === 'approve-databases' || action === 'link-account') {
    const linking = action === 'link-account';
    const now = Date.now();
    if (
      !principal?.auth_time ||
      principal.auth_time * 1000 > now ||
      now - principal.auth_time * 1000 >= 900000
    )
      throw new CliError(
        'INSUFFICIENT_SCOPE',
        'Sign in again before linking or approving this CLI token.'
      );
    const record = await CliToken.findOneAndUpdate(
      // Match missing or null owners only when the admin explicitly confirms linking.
      { ...usable, ownerId: linking ? null : principal.id, expiresAt: { $gt: new Date() } },
      {
        $set: {
          ...(linking && { ownerId: principal.id }),
          authTime: principal.auth_time,
          revision: randomUUID(),
        },
      },
      { returnDocument: 'after' }
    ).lean();
    if (!record)
      throw new CliError(
        'CONFLICT',
        linking
          ? 'This token changed, expired or is already linked. Reload CLI access.'
          : 'Only the owner of a current token can approve it. Link older tokens first.'
      );
    return { metadata: metadata(record) };
  }

  const existing = await CliToken.findOne(usable).select('lifetimeDays').read('primary').lean();
  if (!existing) return null;
  const { token, update } = credential(existing.lifetimeDays);
  const record = await CliToken.findOneAndUpdate(
    usable,
    { $set: { ...update, ownerId: principal?.id ?? null, authTime: principal?.auth_time ?? null } },
    { returnDocument: 'after' }
  ).lean();
  return record ? { token, metadata: metadata(record) } : null;
}
