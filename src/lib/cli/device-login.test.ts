/** @vitest-environment node */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type StoredDoc = {
  _id: string;
  deviceDigest: string;
  userCode: string;
  state: 'pending' | 'approved' | 'denied' | 'consumed';
  tokenEnvelope: string | null;
  tokenName: string | null;
  createdAt: Date;
  expiresAt: Date;
  approvedAt: Date | null;
};

const store = new Map<string, StoredDoc>();
const mintedTokens = vi.hoisted(() => ({
  create: vi.fn(),
  change: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/lib/cli/token-store', () => ({
  createManagedCliToken: mintedTokens.create,
  changeManagedCliToken: mintedTokens.change,
}));

function matchesQuery(doc: StoredDoc, query: Record<string, unknown>) {
  return Object.entries(query).every(([key, value]) => doc[key as keyof StoredDoc] === value);
}

vi.mock('@/models/CliDeviceLogin', () => ({
  default: {
    deleteMany: vi.fn(async (filter: { expiresAt?: { $lte?: Date } }) => {
      const cutoff = filter.expiresAt?.$lte?.getTime();
      if (cutoff === undefined) return { deletedCount: 0 };
      for (const [id, doc] of store.entries()) {
        if (doc.expiresAt.getTime() <= cutoff) store.delete(id);
      }
      return { deletedCount: 0 };
    }),
    create: vi.fn(async (doc: StoredDoc) => {
      for (const existing of store.values()) {
        if (existing.userCode === doc.userCode) {
          throw Object.assign(new Error('dup userCode'), {
            code: 11000,
            keyPattern: { userCode: 1 },
          });
        }
        if (existing.deviceDigest === doc.deviceDigest) {
          throw Object.assign(new Error('dup deviceDigest'), {
            code: 11000,
            keyPattern: { deviceDigest: 1 },
          });
        }
      }
      store.set(doc._id, { ...doc });
      return { ...doc };
    }),
    findOne: vi.fn((query: Record<string, unknown>) => {
      const doc = [...store.values()].find((entry) => matchesQuery(entry, query)) ?? null;
      const chain = {
        read: () => chain,
        lean: async () => (doc ? { ...doc } : null),
      };
      return chain;
    }),
    findOneAndUpdate: vi.fn(
      (
        query: Record<string, unknown>,
        update: { $set?: Partial<StoredDoc> },
        opts?: { returnDocument?: 'before' | 'after' }
      ) => {
        const doc = [...store.values()].find((entry) => matchesQuery(entry, query)) ?? null;
        if (!doc) return { lean: async () => null };
        const before = { ...doc };
        Object.assign(doc, update.$set ?? {});
        const after = { ...doc };
        return { lean: async () => (opts?.returnDocument === 'before' ? before : after) };
      }
    ),
  },
}));

describe('CLI device login service', () => {
  const validDeviceCode = 'a'.repeat(43);
  const validToken = 'servermon_pat_' + 'z'.repeat(43);
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
    process.env.JWT_SECRET = 'test-jwt-secret-for-device-login';
    mintedTokens.create.mockResolvedValue({
      token: validToken,
      metadata: {
        id: 'ssh-laptop',
        name: 'ssh-laptop',
        revision: '17a99de1-3140-4178-8ab7-3f29ea30a631',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        lifetimeDays: 30,
        permissions: ['read', 'write'],
        status: 'active',
      },
    });
    mintedTokens.change.mockResolvedValue({ metadata: { status: 'revoked' } });
  });

  afterEach(() => {
    process.env.JWT_SECRET = originalSecret;
  });

  it('starts, encrypts at rest on approval, and delivers the token exactly once', async () => {
    const { startDeviceLogin, pollDeviceLogin, approveDeviceLogin } =
      await import('./device-login');

    const started = await startDeviceLogin({ deviceCode: validDeviceCode, userCode: 'ABC-234' });
    expect(started.userCode).toBe('ABC-234');
    expect(started.metadata.state).toBe('pending');

    const storedAfterStart = [...store.values()][0];
    expect(storedAfterStart.deviceDigest).toBe(
      createHash('sha256').update(validDeviceCode).digest('hex')
    );

    expect(await pollDeviceLogin({ deviceCode: validDeviceCode })).toEqual({ status: 'pending' });

    const approved = await approveDeviceLogin({
      userCode: 'abc-234',
      name: 'ssh-laptop',
      lifetimeDays: 30,
      permissions: ['read', 'write'],
    });
    expect(approved.state).toBe('approved');
    expect(approved.tokenName).toBe('ssh-laptop');

    // Token is sealed with AES-256-GCM; never stored as plaintext.
    const storedApproved = [...store.values()][0];
    expect(storedApproved.tokenEnvelope).toMatch(/^v1\./);
    expect(storedApproved.tokenEnvelope).not.toContain(validToken);

    // First poll receives the decrypted token and consumes the record.
    const firstPoll = await pollDeviceLogin({ deviceCode: validDeviceCode });
    expect(firstPoll).toMatchObject({
      status: 'approved',
      token: validToken,
      tokenName: 'ssh-laptop',
    });

    // Subsequent poll cannot retrieve the token again.
    expect(await pollDeviceLogin({ deviceCode: validDeviceCode })).toEqual({ status: 'pending' });
    expect([...store.values()][0].tokenEnvelope).toBeNull();
  });

  it('supports denial and prevents approval after denial', async () => {
    const { startDeviceLogin, pollDeviceLogin, approveDeviceLogin, denyDeviceLogin } =
      await import('./device-login');

    await startDeviceLogin({ deviceCode: validDeviceCode, userCode: 'XYZ-789' });
    const denied = await denyDeviceLogin('xyz-789');
    expect(denied.state).toBe('denied');
    expect(await pollDeviceLogin({ deviceCode: validDeviceCode })).toEqual({ status: 'denied' });

    await expect(
      approveDeviceLogin({
        userCode: 'XYZ-789',
        name: 'late',
        lifetimeDays: 30,
        permissions: ['read'],
      })
    ).rejects.toThrow(/denied/i);
    expect(mintedTokens.create).not.toHaveBeenCalled();
  });

  it('retries colliding userCodes on start', async () => {
    const { startDeviceLogin } = await import('./device-login');
    await startDeviceLogin({ deviceCode: 'a'.repeat(43), userCode: 'BCD-234' });
    const second = await startDeviceLogin({ deviceCode: 'b'.repeat(43), userCode: 'BCD-234' });
    expect(second.userCode).not.toBe('BCD-234');
    expect(second.userCode).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
  });
});
