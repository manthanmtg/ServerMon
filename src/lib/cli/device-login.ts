import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import connectDB from '@/lib/db';
import CliDeviceLogin, { type CliDeviceLoginEntry } from '@/models/CliDeviceLogin';
import { CliError } from './contract';
import {
  CLI_DEVICE_CODE_PATTERN,
  CLI_USER_CODE_ALPHABET,
  CLI_USER_CODE_PATTERN,
  type ApproveCliDeviceInput,
  type CliDeviceLoginMetadata,
} from './token-settings';
import { changeManagedCliToken, createManagedCliToken } from './token-store';

export const DEVICE_LOGIN_TTL_MS = 10 * 60 * 1000;
export const DEVICE_POLL_INTERVAL_SECONDS = 3;

function encryptionKey(): Buffer {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new CliError(
      'TRANSPORT_ERROR',
      'Device login is unavailable: JWT_SECRET is not configured on this server.'
    );
  }
  return createHash('sha256').update('servermon/cli/device-login/v1\0').update(secret).digest();
}

export function deviceLoginReady(): boolean {
  return Boolean(process.env.JWT_SECRET);
}

function sealDeviceToken(token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64'),
    cipher.getAuthTag().toString('base64'),
    ciphertext.toString('base64'),
  ].join('.');
}

function openDeviceToken(envelope: string): string {
  const [version, iv, tag, ciphertext] = envelope.split('.');
  if (version !== 'v1' || !iv || !tag || !ciphertext) {
    throw new CliError('INTERNAL_ERROR', 'Invalid encrypted device token.');
  }
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function digestCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

export function generateUserCode(): string {
  const pick = () => {
    const bytes = randomBytes(1);
    return CLI_USER_CODE_ALPHABET[bytes[0] % CLI_USER_CODE_ALPHABET.length];
  };
  return `${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}`;
}

function metadataFromEntry(entry: CliDeviceLoginEntry): CliDeviceLoginMetadata {
  return {
    state: entry.state,
    userCode: entry.userCode,
    tokenName: entry.tokenName,
    createdAt: entry.createdAt.toISOString(),
    expiresAt: entry.expiresAt.toISOString(),
    approvedAt: entry.approvedAt ? entry.approvedAt.toISOString() : null,
  };
}

function isExpired(entry: Pick<CliDeviceLoginEntry, 'expiresAt'>): boolean {
  return entry.expiresAt.getTime() <= Date.now();
}

async function cleanupExpiredDeviceLogins(): Promise<void> {
  await CliDeviceLogin.deleteMany({ expiresAt: { $lte: new Date() } }).catch(() => undefined);
}

function isDuplicateUserCodeError(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 11000) {
    return false;
  }
  const pattern = 'keyPattern' in error ? (error.keyPattern as Record<string, unknown>) : null;
  if (pattern && Object.hasOwn(pattern, 'deviceDigest') && !Object.hasOwn(pattern, 'userCode')) {
    return false;
  }
  return true;
}

export async function startDeviceLogin(options: {
  deviceCode: string;
  userCode?: string;
}): Promise<{ userCode: string; metadata: CliDeviceLoginMetadata }> {
  if (!CLI_DEVICE_CODE_PATTERN.test(options.deviceCode)) {
    throw new CliError('INVALID_INPUT', 'deviceCode must be 43 base64url characters.');
  }
  if (!deviceLoginReady()) {
    throw new CliError(
      'TRANSPORT_ERROR',
      'Device login is unavailable: JWT_SECRET is not configured on this server.'
    );
  }

  const normalizedRequested = options.userCode?.trim().toUpperCase();
  let userCode =
    normalizedRequested && CLI_USER_CODE_PATTERN.test(normalizedRequested)
      ? normalizedRequested
      : generateUserCode();

  await connectDB();
  await cleanupExpiredDeviceLogins();

  const now = new Date();
  const expiresAt = new Date(now.getTime() + DEVICE_LOGIN_TTL_MS);
  const deviceDigest = digestCode(options.deviceCode);

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const created = await CliDeviceLogin.create({
        _id: randomUUID(),
        deviceDigest,
        userCode,
        state: 'pending',
        tokenEnvelope: null,
        tokenName: null,
        createdAt: now,
        expiresAt,
        approvedAt: null,
      });
      return { userCode, metadata: metadataFromEntry(created) };
    } catch (error) {
      if (isDuplicateUserCodeError(error)) {
        userCode = generateUserCode();
        continue;
      }
      if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
        throw new CliError('CONFLICT', 'This device login code is already active.');
      }
      throw error;
    }
  }

  throw new CliError('CONFLICT', 'Could not allocate a free device code; try again.');
}

export async function pollDeviceLogin(options: { deviceCode: string }): Promise<
  | { status: 'pending' }
  | { status: 'denied' }
  | {
      status: 'approved';
      token: string;
      tokenName: string;
      expiresAt: string;
    }
> {
  if (!CLI_DEVICE_CODE_PATTERN.test(options.deviceCode)) {
    throw new CliError('INVALID_INPUT', 'deviceCode must be 43 base64url characters.');
  }

  await connectDB();
  const digest = digestCode(options.deviceCode);
  const doc = await CliDeviceLogin.findOne({ deviceDigest: digest }).read('primary').lean();
  if (!doc) return { status: 'pending' };

  const provided = Buffer.from(digest, 'utf8');
  const stored = Buffer.from(doc.deviceDigest, 'utf8');
  if (provided.length !== stored.length || !timingSafeEqual(provided, stored)) {
    return { status: 'pending' };
  }
  if (isExpired(doc)) return { status: 'pending' };
  if (doc.state === 'denied') return { status: 'denied' };
  if (doc.state !== 'approved' || !doc.tokenEnvelope) {
    return { status: 'pending' };
  }

  // Deliver exactly once by atomically consuming the encrypted envelope.
  const consumed = await CliDeviceLogin.findOneAndUpdate(
    { _id: doc._id, state: 'approved' },
    { $set: { state: 'consumed', tokenEnvelope: null } },
    { returnDocument: 'before' }
  ).lean();
  if (!consumed || !consumed.tokenEnvelope) {
    return { status: 'pending' };
  }

  return {
    status: 'approved',
    token: openDeviceToken(consumed.tokenEnvelope),
    tokenName: consumed.tokenName ?? consumed.userCode,
    expiresAt: consumed.expiresAt.toISOString(),
  };
}

export async function approveDeviceLogin(
  input: ApproveCliDeviceInput,
  principal?: import('../databases/auth').DatabasePrincipal
): Promise<CliDeviceLoginMetadata> {
  const userCode = input.userCode.trim().toUpperCase();
  if (!CLI_USER_CODE_PATTERN.test(userCode)) {
    throw new CliError('RECORD_NOT_FOUND', 'No pending device login with that code.');
  }
  if (!deviceLoginReady()) {
    throw new CliError(
      'TRANSPORT_ERROR',
      'Device login is unavailable: JWT_SECRET is not configured on this server.'
    );
  }

  await connectDB();
  await cleanupExpiredDeviceLogins();

  const existing = await CliDeviceLogin.findOne({ userCode }).read('primary').lean();
  if (!existing || isExpired(existing)) {
    throw new CliError(
      'RECORD_NOT_FOUND',
      'No pending device login with that code (it may have expired).'
    );
  }
  if (existing.state === 'denied') {
    throw new CliError('CONFLICT', 'This device login was denied.');
  }
  if (existing.state === 'consumed') {
    throw new CliError('CONFLICT', 'This device login was already used.');
  }
  if (existing.state === 'approved') {
    return metadataFromEntry(existing);
  }

  const issued = await createManagedCliToken(
    {
      name: input.name,
      lifetimeDays: input.lifetimeDays,
      permissions: input.permissions ?? ['read'],
    },
    principal
  );

  const approvedAt = new Date();
  const updated = await CliDeviceLogin.findOneAndUpdate(
    { _id: existing._id, state: 'pending' },
    {
      $set: {
        state: 'approved',
        tokenEnvelope: sealDeviceToken(issued.token),
        tokenName: issued.metadata.name,
        approvedAt,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    // Another request won the race; revoke the newly minted token so it cannot linger.
    await changeManagedCliToken({
      action: 'revoke',
      id: issued.metadata.id,
      revision: issued.metadata.revision,
    }).catch(() => undefined);
    throw new CliError('CONFLICT', 'The device login changed while approving. Retry.');
  }

  return metadataFromEntry(updated);
}

export async function denyDeviceLogin(rawUserCode: string): Promise<CliDeviceLoginMetadata> {
  const userCode = rawUserCode.trim().toUpperCase();
  if (!CLI_USER_CODE_PATTERN.test(userCode)) {
    throw new CliError('RECORD_NOT_FOUND', 'No pending device login with that code.');
  }

  await connectDB();
  const existing = await CliDeviceLogin.findOne({ userCode }).read('primary').lean();
  if (!existing || isExpired(existing)) {
    throw new CliError(
      'RECORD_NOT_FOUND',
      'No pending device login with that code (it may have expired).'
    );
  }

  if (existing.state !== 'pending') {
    return metadataFromEntry(existing);
  }

  const updated = await CliDeviceLogin.findOneAndUpdate(
    { _id: existing._id, state: 'pending' },
    { $set: { state: 'denied', tokenEnvelope: null } },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new CliError('CONFLICT', 'The device login changed. Retry.');
  }
  return metadataFromEntry(updated);
}
