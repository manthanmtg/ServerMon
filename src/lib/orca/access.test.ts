/** @vitest-environment node */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from './config';

type GrantRecord = {
  _id: string;
  sid?: string;
  owner?: string;
  origin?: string;
  instance?: string;
  expires: Date;
  validUntil?: Date;
};

type QueryFilter = {
  _id?: string;
  sid?: string;
  owner?: string;
  origin?: string;
  instance?: string;
  expires?: { $gt: Date };
  validUntil?: { $gt: Date };
};

const state = vi.hoisted(() => ({
  docs: new Map<string, GrantRecord>(),
  indexes: [] as Array<{ key: Record<string, number>; options?: { expireAfterSeconds: number } }>,
  userExists: vi.fn(),
  connectDB: vi.fn(),
}));

function matches(doc: GrantRecord, filter: QueryFilter): boolean {
  if (filter._id !== undefined && doc._id !== filter._id) return false;
  if (filter.sid !== undefined && doc.sid !== filter.sid) return false;
  if (filter.owner !== undefined && doc.owner !== filter.owner) return false;
  if (filter.origin !== undefined && doc.origin !== filter.origin) return false;
  if (filter.instance !== undefined && doc.instance !== filter.instance) return false;
  if (filter.expires && !(doc.expires.getTime() > filter.expires.$gt.getTime())) return false;
  if (
    filter.validUntil &&
    (!doc.validUntil || !(doc.validUntil.getTime() > filter.validUntil.$gt.getTime()))
  ) {
    return false;
  }
  return true;
}

const mockCollection = {
  createIndex: vi.fn(
    async (key: Record<string, number>, options?: { expireAfterSeconds: number }) => {
      state.indexes.push({ key, options });
    }
  ),
  insertOne: vi.fn(async (doc: GrantRecord) => {
    state.docs.set(doc._id, { ...doc });
  }),
  findOne: vi.fn(async (filter: QueryFilter) => {
    for (const doc of state.docs.values()) {
      if (matches(doc, filter)) return doc;
    }
    return null;
  }),
  findOneAndDelete: vi.fn(async (filter: QueryFilter) => {
    for (const [id, doc] of state.docs.entries()) {
      if (matches(doc, filter)) {
        state.docs.delete(id);
        return doc;
      }
    }
    return null;
  }),
  updateOne: vi.fn(
    async (
      filter: { _id: string },
      update: { $set: { expires: Date } },
      opts?: { upsert?: boolean }
    ) => {
      const existing = state.docs.get(filter._id);
      if (existing) {
        state.docs.set(filter._id, { ...existing, ...update.$set });
      } else if (opts?.upsert) {
        state.docs.set(filter._id, { _id: filter._id, ...update.$set });
      }
    }
  ),
  deleteMany: vi.fn(async (filter: QueryFilter) => {
    for (const [id, doc] of state.docs.entries()) {
      if (matches(doc, filter)) state.docs.delete(id);
    }
  }),
};

vi.mock('../db', () => ({
  default: state.connectDB,
}));

vi.mock('../../models/User', () => ({
  default: {
    exists: state.userExists,
  },
}));

import { allowed, authorize, cookie, exchange, revoke, ticket } from './access';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const baseConfig: Config = {
  app: 'https://app.example.org',
  client: 'https://orca.example.org',
  owner: 'a'.repeat(24),
  user: 'orcauser',
  mode: 'managed',
  port: 6768,
  gateway: 8919,
};

const NOW = new Date('2026-12-28T12:00:00.000Z');
const NOW_SEC = Math.floor(NOW.getTime() / 1000);
const SID = '550e8400-e29b-41d4-a716-446655440000';

function makeActor(
  overrides?: Partial<{ sid: string; auth_time: number; exp: number; id: string; role: string }>
) {
  return {
    sid: overrides?.sid ?? SID,
    auth_time: overrides?.auth_time ?? NOW_SEC - 60,
    exp: overrides?.exp ?? NOW_SEC + 3600,
    user: {
      id: overrides?.id ?? baseConfig.owner,
      role: overrides?.role ?? 'admin',
    },
  };
}

describe('orca access', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    state.docs.clear();
    state.indexes.length = 0;
    vi.clearAllMocks();
    state.connectDB.mockResolvedValue({
      connection: {
        collection: () => mockCollection,
      },
    });
    state.userExists.mockResolvedValue({ _id: baseConfig.owner });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('authorize', () => {
    it('returns the parsed actor for a valid active owner session', async () => {
      const payload = makeActor();
      const result = await authorize(baseConfig, payload);

      expect(result).toEqual(payload);
      expect(state.userExists).toHaveBeenCalledWith({
        _id: baseConfig.owner,
        role: 'admin',
        isActive: true,
      });
    });

    it('rejects malformed payloads, non-admins, and mismatched owners', async () => {
      expect(await authorize(baseConfig, null)).toBeUndefined();
      expect(await authorize(baseConfig, makeActor({ sid: 'not-a-uuid' }))).toBeUndefined();
      expect(await authorize(baseConfig, makeActor({ role: 'user' }))).toBeUndefined();
      expect(await authorize(baseConfig, makeActor({ id: 'b'.repeat(24) }))).toBeUndefined();
      expect(state.connectDB).not.toHaveBeenCalled();
    });

    it('rejects expired tokens and sessions older than 24 hours', async () => {
      expect(await authorize(baseConfig, makeActor({ exp: NOW_SEC }))).toBeUndefined();
      expect(
        await authorize(baseConfig, makeActor({ auth_time: NOW_SEC - 86400 }))
      ).toBeUndefined();
      expect(state.connectDB).not.toHaveBeenCalled();
    });

    it('rejects revoked sessions and inactive users', async () => {
      state.docs.set('logout-' + SID, {
        _id: 'logout-' + SID,
        expires: new Date(NOW.getTime() + 3600_000),
      });
      expect(await authorize(baseConfig, makeActor())).toBeUndefined();

      state.docs.clear();
      state.userExists.mockResolvedValueOnce(null);
      expect(await authorize(baseConfig, makeActor())).toBeUndefined();
    });
  });

  describe('revoke', () => {
    it('ignores non-string and non-UUID session identifiers without touching the database', async () => {
      await revoke(undefined);
      await revoke(123);
      await revoke('invalid-sid');

      expect(state.connectDB).not.toHaveBeenCalled();
    });

    it('records a 26-hour logout tombstone, creates a TTL index, and deletes grants for the sid', async () => {
      state.docs.set('ticket-1', {
        _id: 'ticket-1',
        sid: SID,
        expires: new Date(NOW.getTime() + 30_000),
      });
      state.docs.set('access-1', {
        _id: 'access-1',
        sid: SID,
        expires: new Date(NOW.getTime() + 60_000),
      });
      state.docs.set('other-1', {
        _id: 'other-1',
        sid: '660e8400-e29b-41d4-a716-446655440000',
        expires: new Date(NOW.getTime() + 60_000),
      });

      await revoke(SID);

      expect(state.indexes).toContainEqual({
        key: { expires: 1 },
        options: { expireAfterSeconds: 0 },
      });
      expect(state.docs.get('logout-' + SID)?.expires).toEqual(
        new Date(NOW.getTime() + 26 * 3600_000)
      );
      expect(state.docs.has('ticket-1')).toBe(false);
      expect(state.docs.has('access-1')).toBe(false);
      expect(state.docs.has('other-1')).toBe(true);
    });
  });

  describe('ticket and exchange', () => {
    it('stores a hashed short-lived ticket and exchanges it once for a hardened cookie', async () => {
      const actor = await authorize(baseConfig, makeActor({ exp: NOW_SEC + 7200 }));
      const code = await ticket(baseConfig, actor!);

      expect(code).toMatch(/^[a-f0-9]{64}$/);
      const storedTicket = state.docs.get(sha256(code));
      expect(storedTicket).toBeDefined();
      expect(storedTicket?.expires).toEqual(new Date(NOW.getTime() + 30_000));
      expect(storedTicket?.validUntil).toEqual(new Date((NOW_SEC + 7200) * 1000));

      const setCookie = await exchange(baseConfig, code);
      expect(setCookie).toMatch(
        new RegExp(`^${cookie}=[a-f0-9]{64}; Path=/; HttpOnly; Secure; SameSite=Strict; Expires=`)
      );
      expect(state.docs.has(sha256(code))).toBe(false);

      // Single-use ticket cannot be exchanged a second time.
      expect(await exchange(baseConfig, code)).toBeUndefined();
    });

    it('caps grant validity at 24 hours past auth_time even if exp is later', async () => {
      const authTime = NOW_SEC - 3600;
      const actor = await authorize(
        baseConfig,
        makeActor({ auth_time: authTime, exp: NOW_SEC + 172_800 })
      );
      const code = await ticket(baseConfig, actor!);

      const stored = state.docs.get(sha256(code));
      expect(stored?.validUntil).toEqual(new Date((authTime + 86_400) * 1000));
    });

    it('rejects expired tickets, revoked sessions, and mismatched instance configuration', async () => {
      const actor = await authorize(baseConfig, makeActor());

      const expiredCode = await ticket(baseConfig, actor!);
      vi.advanceTimersByTime(30_000);
      expect(await exchange(baseConfig, expiredCode)).toBeUndefined();

      const revokedCode = await ticket(baseConfig, actor!);
      await revoke(SID);
      expect(await exchange(baseConfig, revokedCode)).toBeUndefined();

      state.docs.clear();
      const configCode = await ticket(baseConfig, actor!);
      expect(await exchange({ ...baseConfig, port: 6769 }, configCode)).toBeUndefined();
      expect(
        await exchange({ ...baseConfig, client: 'https://other.example.org' }, configCode)
      ).toBeUndefined();
      expect(
        await exchange({ ...baseConfig, codexHome: '/var/lib/codex' }, configCode)
      ).toBeUndefined();
    });

    it('rejects exchange when the owner account is deactivated after ticket issuance', async () => {
      const actor = await authorize(baseConfig, makeActor());
      const code = await ticket(baseConfig, actor!);
      state.userExists.mockResolvedValueOnce(null);

      expect(await exchange(baseConfig, code)).toBeUndefined();
      // The ticket is still consumed so it cannot be replayed later.
      expect(state.docs.has(sha256(code))).toBe(false);
    });
  });

  describe('allowed', () => {
    async function issueCookieHeader(config = baseConfig) {
      const actor = await authorize(config, makeActor());
      const code = await ticket(config, actor!);
      const setCookie = await exchange(config, code);
      return setCookie!.split(';')[0];
    }

    it('accepts a valid cookie alone or alongside other cookies', async () => {
      const pair = await issueCookieHeader();

      expect(await allowed(baseConfig, pair)).toBe(true);
      expect(await allowed(baseConfig, `foo=bar; ${pair}; baz=qux`)).toBe(true);
      expect(await allowed(baseConfig, `${pair}; other=1`)).toBe(true);
    });

    it('rejects missing, malformed, or similarly named cookies without querying the database', async () => {
      expect(await allowed(baseConfig)).toBe(false);
      expect(await allowed(baseConfig, '')).toBe(false);
      expect(await allowed(baseConfig, `${cookie}=short`)).toBe(false);
      expect(await allowed(baseConfig, `${cookie}=${'g'.repeat(64)}`)).toBe(false);
      expect(await allowed(baseConfig, `x${cookie}=${'a'.repeat(64)}`)).toBe(false);
      expect(state.connectDB).not.toHaveBeenCalled();
    });

    it('rejects access cookies when expired, revoked, or bound to a different config', async () => {
      const pair = await issueCookieHeader();

      expect(await allowed({ ...baseConfig, app: 'https://other-app.example.org' }, pair)).toBe(
        false
      );
      expect(await allowed({ ...baseConfig, profile: '/var/lib/orca' }, pair)).toBe(false);

      await revoke(SID);
      expect(await allowed(baseConfig, pair)).toBe(false);

      // Re-issue and verify expiration boundary.
      state.docs.clear();
      const freshPair = await issueCookieHeader();
      vi.advanceTimersByTime(3600_000);
      expect(await allowed(baseConfig, freshPair)).toBe(false);
    });
  });
});
