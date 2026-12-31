/** @vitest-environment node */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connectDB: vi.fn(),
  ticketCreate: vi.fn(),
  ticketFindOneAndDelete: vi.fn(),
  tokenFindOne: vi.fn(),
  nodeFindOne: vi.fn(),
}));

vi.mock('../db', () => ({
  default: () => mocks.connectDB(),
}));

vi.mock('../../models/CliTerminalTicket', () => ({
  default: {
    create: (...args: unknown[]) => mocks.ticketCreate(...args),
    findOneAndDelete: (...args: unknown[]) => mocks.ticketFindOneAndDelete(...args),
  },
}));

vi.mock('../../models/CliToken', () => ({
  default: {
    findOne: (...args: unknown[]) => mocks.tokenFindOne(...args),
  },
}));

vi.mock('../../models/Node', () => ({
  default: {
    findOne: (...args: unknown[]) => mocks.nodeFindOne(...args),
  },
}));

import { CliError } from './contract';
import { issueTerminalTicket, redeemTerminalTicket, terminalAccess } from './terminal-auth';

const NOW_MS = Date.UTC(2026, 11, 31, 1, 0, 0);
const NODE_ID = '507f1f77bcf86cd799439011';

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function mockNodeLookup(result: { _id: string } | null) {
  const lean = vi.fn().mockResolvedValue(result);
  const select = vi.fn().mockReturnValue({ lean });
  mocks.nodeFindOne.mockReturnValue({ select });
  return { select, lean };
}

function mockTokenLookup(result: { expiresAt: Date } | null) {
  const lean = vi.fn().mockResolvedValue(result);
  const read = vi.fn().mockReturnValue({ lean });
  const select = vi.fn().mockReturnValue({ read });
  mocks.tokenFindOne.mockReturnValue({ select });
  return { select, read, lean };
}

describe('CLI terminal authentication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    mocks.connectDB.mockResolvedValue(undefined);
    mocks.ticketCreate.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('issueTerminalTicket', () => {
    it('stores a SHA-256 digest with a 30s expiry for local shell tickets', async () => {
      const { ticket } = await issueTerminalTicket('Ops-Token', 'rev-1');

      expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(mocks.nodeFindOne).not.toHaveBeenCalled();
      expect(mocks.ticketCreate).toHaveBeenCalledWith({
        _id: sha256(ticket),
        tokenName: 'Ops-Token',
        revision: 'rev-1',
        nodeId: undefined,
        expiresAt: new Date(NOW_MS + 30_000),
      });
    });

    it('looks up Fleet nodes by ObjectId or slug and persists the resolved nodeId', async () => {
      mockNodeLookup({ _id: NODE_ID });
      await issueTerminalTicket('ops', 'rev-1', NODE_ID);
      expect(mocks.nodeFindOne).toHaveBeenLastCalledWith({ _id: NODE_ID });
      expect(mocks.ticketCreate).toHaveBeenLastCalledWith(
        expect.objectContaining({ nodeId: NODE_ID })
      );

      mockNodeLookup({ _id: NODE_ID });
      await issueTerminalTicket('ops', 'rev-1', 'web-prod-01');
      expect(mocks.nodeFindOne).toHaveBeenLastCalledWith({ slug: 'web-prod-01' });
      expect(mocks.ticketCreate).toHaveBeenLastCalledWith(
        expect.objectContaining({ nodeId: NODE_ID })
      );
    });

    it('throws RECORD_NOT_FOUND without creating a ticket when the Fleet node is unknown', async () => {
      mockNodeLookup(null);

      await expect(issueTerminalTicket('ops', 'rev-1', 'missing-node')).rejects.toSatisfy(
        (err: unknown) => err instanceof CliError && err.code === 'RECORD_NOT_FOUND'
      );
      expect(mocks.ticketCreate).not.toHaveBeenCalled();
    });
  });

  describe('terminalAccess', () => {
    it('queries primary storage for a live execute token with lowercased name and revision', async () => {
      const expiresAt = new Date(NOW_MS + 86_400_000);
      const chain = mockTokenLookup({ expiresAt });

      const result = await terminalAccess({ tokenName: 'Ops-Token', revision: 'rev-2' });

      expect(result).toBe(expiresAt.getTime());
      expect(mocks.tokenFindOne).toHaveBeenCalledWith({
        _id: 'ops-token',
        revision: 'rev-2',
        revokedAt: null,
        expiresAt: { $gt: new Date(NOW_MS) },
        permissions: 'execute',
      });
      expect(chain.select).toHaveBeenCalledWith('expiresAt');
      expect(chain.read).toHaveBeenCalledWith('primary');
    });

    it('returns undefined when no matching execute token is active', async () => {
      mockTokenLookup(null);

      await expect(
        terminalAccess({ tokenName: 'ops', revision: 'rev-old' })
      ).resolves.toBeUndefined();
    });
  });

  describe('redeemTerminalTicket', () => {
    it('rejects malformed payloads before connecting to MongoDB', async () => {
      await expect(redeemTerminalTicket(null)).resolves.toBeNull();
      await expect(redeemTerminalTicket({ ticket: 'too-short' })).resolves.toBeNull();
      await expect(
        redeemTerminalTicket({ ticket: 'a'.repeat(43), extra: true })
      ).resolves.toBeNull();
      expect(mocks.connectDB).not.toHaveBeenCalled();
      expect(mocks.ticketFindOneAndDelete).not.toHaveBeenCalled();
    });

    it('atomically claims an unexpired ticket and returns the live token expiry', async () => {
      const ticket = 'b'.repeat(43);
      const grant = { tokenName: 'Ops-Token', revision: 'rev-1', nodeId: NODE_ID };
      const tokenExpiresAt = new Date(NOW_MS + 3_600_000);

      mocks.ticketFindOneAndDelete.mockReturnValue({
        lean: vi.fn().mockResolvedValue(grant),
      });
      mockTokenLookup({ expiresAt: tokenExpiresAt });

      const redeemed = await redeemTerminalTicket({ ticket });

      expect(mocks.connectDB).toHaveBeenCalledTimes(1);
      expect(mocks.ticketFindOneAndDelete).toHaveBeenCalledWith({
        _id: sha256(ticket),
        expiresAt: { $gt: new Date(NOW_MS) },
      });
      expect(redeemed).toEqual({ ...grant, expiresAt: tokenExpiresAt.getTime() });
    });

    it('returns null when the ticket is missing, expired, or already redeemed', async () => {
      mocks.ticketFindOneAndDelete.mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      });

      await expect(redeemTerminalTicket({ ticket: 'c'.repeat(43) })).resolves.toBeNull();
      expect(mocks.tokenFindOne).not.toHaveBeenCalled();
    });

    it('returns null when the issuing token lost execute access after ticket issuance', async () => {
      mocks.ticketFindOneAndDelete.mockReturnValue({
        lean: vi.fn().mockResolvedValue({ tokenName: 'ops', revision: 'rev-1' }),
      });
      mockTokenLookup(null);

      await expect(redeemTerminalTicket({ ticket: 'd'.repeat(43) })).resolves.toBeNull();
    });
  });
});
