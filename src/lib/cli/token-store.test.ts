/** @vitest-environment node */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliTokenEntry } from '@/models/CliToken';

const mocks = vi.hoisted(() => ({
  connectDB: vi.fn(),
  findOne: vi.fn(),
  find: vi.fn(),
  create: vi.fn(),
  deleteOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  default: mocks.connectDB,
}));

vi.mock('@/models/CliToken', () => ({
  default: {
    findOne: mocks.findOne,
    find: mocks.find,
    create: mocks.create,
    deleteOne: mocks.deleteOne,
    findOneAndUpdate: mocks.findOneAndUpdate,
  },
}));

import {
  changeManagedCliToken,
  createManagedCliToken,
  environmentCliTokenStatus,
  listManagedCliTokens,
  verifyCliToken,
} from './token-store';

const NOW = new Date('2026-12-13T23:00:00.000Z');
const FUTURE = new Date('2027-01-12T23:00:00.000Z');
const PAST = new Date('2026-12-01T00:00:00.000Z');

function sha256Hex(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function mockFindOneChain<T>(resolved: T) {
  const lean = vi.fn().mockResolvedValue(resolved);
  const read = vi.fn().mockReturnValue({ lean });
  const select = vi.fn().mockReturnValue({ read });
  mocks.findOne.mockReturnValue({ select });
  return { select, read, lean };
}

function mockFindChain<T>(resolved: T) {
  const lean = vi.fn().mockResolvedValue(resolved);
  const read = vi.fn().mockReturnValue({ lean });
  const sort = vi.fn().mockReturnValue({ read });
  mocks.find.mockReturnValue({ sort });
  return { sort, read, lean };
}

describe('CLI token store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.unstubAllEnvs();
    delete process.env.SERVERMON_CLI_TOKEN_SHA256;
    delete process.env.SERVERMON_CLI_TOKEN_EXPIRES_AT;
    mocks.connectDB.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('environmentCliTokenStatus', () => {
    it('returns null when env token variables are missing or malformed', () => {
      expect(environmentCliTokenStatus()).toBeNull();

      vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', 'not-a-sha256-digest');
      vi.stubEnv('SERVERMON_CLI_TOKEN_EXPIRES_AT', FUTURE.toISOString());
      expect(environmentCliTokenStatus()).toBeNull();

      vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', sha256Hex('valid-env-token'));
      vi.stubEnv('SERVERMON_CLI_TOKEN_EXPIRES_AT', 'not-a-date');
      expect(environmentCliTokenStatus()).toBeNull();
    });

    it('reports active and expired statuses for valid environment credentials', () => {
      vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', sha256Hex('env-secret'));
      vi.stubEnv('SERVERMON_CLI_TOKEN_EXPIRES_AT', FUTURE.toISOString());
      expect(environmentCliTokenStatus()).toEqual({
        expiresAt: FUTURE.toISOString(),
        status: 'active',
      });

      vi.stubEnv('SERVERMON_CLI_TOKEN_EXPIRES_AT', NOW.toISOString());
      expect(environmentCliTokenStatus()).toEqual({
        expiresAt: NOW.toISOString(),
        status: 'expired',
      });
    });
  });

  describe('verifyCliToken', () => {
    it('verifies an active environment token with read-only scope without querying MongoDB', async () => {
      const secret = 'servermon_pat_env_token';
      vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', sha256Hex(secret));
      vi.stubEnv('SERVERMON_CLI_TOKEN_EXPIRES_AT', FUTURE.toISOString());

      const result = await verifyCliToken(secret);

      expect(result).toEqual({
        scope: 'read',
        permissions: ['read'],
        expiresAt: FUTURE.toISOString(),
      });
      expect(mocks.connectDB).not.toHaveBeenCalled();
      expect(mocks.findOne).not.toHaveBeenCalled();
    });

    it('falls back to MongoDB when environment token is expired or mismatched', async () => {
      const envSecret = 'servermon_pat_env_expired';
      const dbSecret = 'servermon_pat_db_secret';
      vi.stubEnv('SERVERMON_CLI_TOKEN_SHA256', sha256Hex(envSecret));
      vi.stubEnv('SERVERMON_CLI_TOKEN_EXPIRES_AT', PAST.toISOString());

      const chain = mockFindOneChain({
        name: 'CI Deploy',
        expiresAt: FUTURE,
        permissions: ['write', 'read'],
      });

      const result = await verifyCliToken(dbSecret);

      expect(mocks.connectDB).toHaveBeenCalledTimes(1);
      expect(mocks.findOne).toHaveBeenCalledWith({
        digest: sha256Hex(dbSecret),
        expiresAt: { $gt: NOW },
        revokedAt: null,
      });
      expect(chain.select).toHaveBeenCalledWith('name expiresAt permissions ownerId authTime');
      expect(chain.read).toHaveBeenCalledWith('primary');
      expect(result).toEqual({
        scope: 'read write',
        permissions: ['read', 'write'],
        tokenName: 'CI Deploy',
        expiresAt: FUTURE.toISOString(),
      });
    });

    it('defaults legacy undefined permissions to read and rejects empty/invalid permissions or missing rows', async () => {
      mockFindOneChain(null);
      expect(await verifyCliToken('unknown-token')).toBeNull();

      mockFindOneChain({ name: 'Legacy', expiresAt: FUTURE, permissions: undefined });
      expect(await verifyCliToken('legacy-token')).toEqual({
        scope: 'read',
        permissions: ['read'],
        tokenName: 'Legacy',
        expiresAt: FUTURE.toISOString(),
      });

      mockFindOneChain({ name: 'Corrupt', expiresAt: FUTURE, permissions: ['admin'] });
      expect(await verifyCliToken('corrupt-token')).toBeNull();
    });
  });

  describe('listManagedCliTokens', () => {
    it('maps active, expired, and revoked tokens with normalized permissions', async () => {
      const rows: CliTokenEntry[] = [
        {
          _id: 'active',
          name: 'Active',
          revision: '11111111-1111-4111-8111-111111111111',
          createdAt: PAST,
          expiresAt: FUTURE,
          lifetimeDays: 30,
          permissions: ['execute', 'read'],
          revokedAt: null,
        },
        {
          _id: 'expired',
          name: 'Expired',
          revision: '22222222-2222-4222-8222-222222222222',
          createdAt: PAST,
          expiresAt: NOW,
          lifetimeDays: 30,
          revokedAt: null,
        },
        {
          _id: 'revoked',
          name: 'Revoked',
          revision: '33333333-3333-4333-8333-333333333333',
          createdAt: PAST,
          expiresAt: FUTURE,
          lifetimeDays: 90,
          permissions: [],
          revokedAt: PAST,
        },
      ];
      const chain = mockFindChain(rows);

      const list = await listManagedCliTokens();

      expect(chain.sort).toHaveBeenCalledWith({ createdAt: -1 });
      expect(chain.read).toHaveBeenCalledWith('primary');
      expect(list).toEqual([
        {
          id: 'active',
          unlinked: true,
          name: 'Active',
          revision: '11111111-1111-4111-8111-111111111111',
          createdAt: PAST.toISOString(),
          expiresAt: FUTURE.toISOString(),
          lifetimeDays: 30,
          permissions: ['read', 'execute'],
          status: 'active',
        },
        {
          id: 'expired',
          name: 'Expired',
          revision: '22222222-2222-4222-8222-222222222222',
          createdAt: PAST.toISOString(),
          expiresAt: NOW.toISOString(),
          lifetimeDays: 30,
          permissions: ['read'],
          status: 'expired',
        },
        {
          id: 'revoked',
          name: 'Revoked',
          revision: '33333333-3333-4333-8333-333333333333',
          createdAt: PAST.toISOString(),
          expiresAt: FUTURE.toISOString(),
          lifetimeDays: 90,
          permissions: [],
          status: 'revoked',
        },
      ]);
    });
  });

  describe('createManagedCliToken', () => {
    it('generates a hashed PAT, defaults permissions to read, and returns token plus metadata', async () => {
      mocks.create.mockImplementation(async (doc: CliTokenEntry) => doc);

      const result = await createManagedCliToken({
        name: 'Deploy Bot',
        lifetimeDays: 30,
      });

      expect(result.token).toMatch(/^servermon_pat_[A-Za-z0-9_-]{43}$/);
      expect(mocks.create).toHaveBeenCalledTimes(1);
      const saved = mocks.create.mock.calls[0][0] as CliTokenEntry;
      expect(saved._id).toBe('deploy bot');
      expect(saved.digest).toBe(sha256Hex(result.token));
      expect(saved.permissions).toEqual(['read']);
      expect(saved.createdAt).toEqual(NOW);
      expect(saved.expiresAt).toEqual(FUTURE);
      expect(result.metadata).toEqual({
        id: 'deploy bot',
        unlinked: true,
        name: 'Deploy Bot',
        revision: saved.revision,
        createdAt: NOW.toISOString(),
        expiresAt: FUTURE.toISOString(),
        lifetimeDays: 30,
        permissions: ['read'],
        status: 'active',
      });
    });
  });

  describe('changeManagedCliToken', () => {
    const id = 'deploy-bot';
    const revision = '11111111-1111-4111-8111-111111111111';

    it('links only active unowned tokens using a fresh session without replacing the secret or grants', async () => {
      const input = { id, revision, action: 'link-account' } as const;
      const owner = { id: '0123456789abcdef01234567', auth_time: NOW.getTime() / 1000 };
      for (const auth_time of [undefined, owner.auth_time - 900, owner.auth_time + 1]) {
        await expect(changeManagedCliToken(input, { ...owner, auth_time })).rejects.toThrow(
          'Sign in again'
        );
      }
      expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
      mocks.findOneAndUpdate.mockReturnValueOnce({ lean: vi.fn().mockResolvedValue(null) });
      await expect(changeManagedCliToken(input, owner)).rejects.toThrow('already linked');
      expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: id, revision, revokedAt: null, ownerId: null, expiresAt: { $gt: NOW } },
        { $set: { ownerId: owner.id, authTime: owner.auth_time, revision: expect.any(String) } },
        { returnDocument: 'after' }
      );
    });

    it('checks ownership, expiry and the original browser authentication time for database approval', async () => {
      const action = { id, revision, action: 'approve-databases' } as const;
      const owner = { id: '0123456789abcdef01234567', auth_time: NOW.getTime() / 1000 - 60 };
      for (const auth_time of [undefined, owner.auth_time - 840, owner.auth_time + 61]) {
        await expect(changeManagedCliToken(action, { ...owner, auth_time })).rejects.toThrow(
          'Sign in again'
        );
      }
      expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
      mocks.findOneAndUpdate.mockReturnValueOnce({ lean: vi.fn().mockResolvedValue(null) });
      await expect(changeManagedCliToken(action, owner)).rejects.toThrow('Only the owner');
      expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: id, revision, revokedAt: null, ownerId: owner.id, expiresAt: { $gt: NOW } },
        { $set: { authTime: owner.auth_time, revision: expect.any(String) } },
        { returnDocument: 'after' }
      );
    });
    it('removes only revoked or expired tokens matching id and revision', async () => {
      mocks.deleteOne.mockResolvedValueOnce({ deletedCount: 1 });
      expect(await changeManagedCliToken({ action: 'remove', id, revision })).toEqual({
        removed: id,
      });
      expect(mocks.deleteOne).toHaveBeenCalledWith({
        _id: id,
        revision,
        $or: [{ revokedAt: { $ne: null } }, { expiresAt: { $lte: NOW } }],
      });

      mocks.deleteOne.mockResolvedValueOnce({ deletedCount: 0 });
      expect(await changeManagedCliToken({ action: 'remove', id, revision })).toBeNull();
    });

    it('revokes an active token by clearing its digest and rotating revision', async () => {
      const revokedRow: CliTokenEntry = {
        _id: id,
        name: 'Deploy Bot',
        revision: '44444444-4444-4444-8444-444444444444',
        createdAt: PAST,
        expiresAt: FUTURE,
        lifetimeDays: 30,
        permissions: ['read', 'write'],
        revokedAt: NOW,
      };
      const lean = vi.fn().mockResolvedValue(revokedRow);
      mocks.findOneAndUpdate.mockReturnValue({ lean });

      const result = await changeManagedCliToken({ action: 'revoke', id, revision });

      expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: id, revision, revokedAt: null },
        {
          $set: { revokedAt: NOW, revision: expect.any(String) },
          $unset: { digest: 1 },
        },
        { returnDocument: 'after' }
      );
      expect(result).toEqual({
        metadata: {
          id,
          name: 'Deploy Bot',
          revision: '44444444-4444-4444-8444-444444444444',
          createdAt: PAST.toISOString(),
          expiresAt: FUTURE.toISOString(),
          lifetimeDays: 30,
          permissions: ['read', 'write'],
          status: 'revoked',
        },
      });
    });

    it('rotates a usable token and returns null when missing or concurrently updated', async () => {
      mockFindOneChain(null);
      expect(await changeManagedCliToken({ action: 'rotate', id, revision })).toBeNull();
      expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();

      mockFindOneChain({ lifetimeDays: 90 });
      const newExpiry = new Date(NOW.getTime() + 90 * 86_400_000);
      mocks.findOneAndUpdate.mockImplementationOnce((_filter, update) => ({
        lean: vi.fn().mockResolvedValue({
          _id: id,
          name: 'Deploy Bot',
          revision: update.$set.revision,
          createdAt: PAST,
          expiresAt: update.$set.expiresAt,
          lifetimeDays: 90,
          permissions: ['execute'],
          revokedAt: null,
        } satisfies CliTokenEntry),
      }));

      const rotated = await changeManagedCliToken({ action: 'rotate', id, revision });

      expect(rotated).not.toBeNull();
      if (!rotated || !('token' in rotated) || !rotated.token) {
        throw new Error('Expected rotated token result');
      }
      expect(rotated.token).toMatch(/^servermon_pat_[A-Za-z0-9_-]{43}$/);
      const updateArg = mocks.findOneAndUpdate.mock.calls[0][1] as {
        $set: { digest: string; revision: string; expiresAt: Date };
      };
      expect(updateArg.$set.digest).toBe(sha256Hex(rotated.token));
      expect(updateArg.$set.expiresAt).toEqual(newExpiry);
      expect(rotated.metadata).toMatchObject({
        id,
        lifetimeDays: 90,
        permissions: ['execute'],
        expiresAt: newExpiry.toISOString(),
        status: 'active',
      });
    });
  });
});
