import { describe, expect, it } from 'vitest';
import {
  approveCliDeviceInput,
  changeCliTokenInput,
  CLI_DEVICE_CODE_PATTERN,
  CLI_PERMISSIONS,
  CLI_USER_CODE_ALPHABET,
  cliDeviceLoginMetadata,
  cliPermissionSet,
  cliTokenLifetime,
  cliTokenList,
  cliTokenMetadata,
  cliTokenName,
  cliUserCode,
  createCliTokenInput,
  denyCliDeviceInput,
} from './token-settings';

const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';
const VALID_ISO = '2026-12-20T12:00:00.000Z';

describe('cli token-settings schemas', () => {
  it('defines the closed RWX permission set', () => {
    expect(CLI_PERMISSIONS).toEqual(['read', 'write', 'execute']);
  });

  describe('cliTokenName', () => {
    it('trims valid names and allows spaces, dots, hyphens, and underscores', () => {
      expect(cliTokenName.parse('  ci-runner_01.prod main  ')).toBe('ci-runner_01.prod main');
      expect(cliTokenName.parse('a')).toBe('a');
      expect(cliTokenName.parse('a'.repeat(60))).toHaveLength(60);
    });

    it('rejects empty names, leading punctuation, invalid chars, and names over 60 chars', () => {
      expect(cliTokenName.safeParse('').success).toBe(false);
      expect(cliTokenName.safeParse('   ').success).toBe(false);
      expect(cliTokenName.safeParse('-leading').success).toBe(false);
      expect(cliTokenName.safeParse('_leading').success).toBe(false);
      expect(cliTokenName.safeParse('.leading').success).toBe(false);
      expect(cliTokenName.safeParse('bad/slash').success).toBe(false);
      expect(cliTokenName.safeParse('a'.repeat(61)).success).toBe(false);
    });
  });

  describe('cliTokenLifetime', () => {
    it('accepts only 30 or 90 days', () => {
      expect(cliTokenLifetime.parse(30)).toBe(30);
      expect(cliTokenLifetime.parse(90)).toBe(90);
      expect(cliTokenLifetime.safeParse(7).success).toBe(false);
      expect(cliTokenLifetime.safeParse(365).success).toBe(false);
      expect(cliTokenLifetime.safeParse('30').success).toBe(false);
    });
  });

  describe('cliPermissionSet', () => {
    it('canonicalizes permission ordering to read, write, execute', () => {
      expect(cliPermissionSet.parse(['execute', 'read', 'write'])).toEqual([
        'read',
        'write',
        'execute',
      ]);
      expect(cliPermissionSet.parse(['execute', 'read'])).toEqual(['read', 'execute']);
    });

    it('rejects empty arrays, duplicates, and unknown permissions', () => {
      expect(cliPermissionSet.safeParse([]).success).toBe(false);
      expect(cliPermissionSet.safeParse(['read', 'read']).success).toBe(false);
      expect(cliPermissionSet.safeParse(['admin']).success).toBe(false);
      expect(cliPermissionSet.safeParse(['terminal']).success).toBe(false);
    });
  });

  describe('createCliTokenInput', () => {
    it('accepts valid input with or without permissions and rejects unknown keys', () => {
      expect(createCliTokenInput.parse({ name: 'deploy', lifetimeDays: 30 })).toEqual({
        name: 'deploy',
        lifetimeDays: 30,
      });
      expect(
        createCliTokenInput.parse({
          name: 'ops',
          lifetimeDays: 90,
          permissions: ['write', 'read'],
        })
      ).toEqual({
        name: 'ops',
        lifetimeDays: 90,
        permissions: ['read', 'write'],
      });
      expect(
        createCliTokenInput.safeParse({ name: 'deploy', lifetimeDays: 30, extra: true }).success
      ).toBe(false);
    });
  });

  describe('changeCliTokenInput', () => {
    it.each(['rotate', 'revoke', 'remove'] as const)(
      'accepts %s action with valid name and uuid revision',
      (action) => {
        expect(changeCliTokenInput.parse({ id: 'ci-token', revision: VALID_UUID, action })).toEqual(
          {
            id: 'ci-token',
            revision: VALID_UUID,
            action,
          }
        );
      }
    );

    it('rejects invalid actions, non-uuid revisions, and extra properties', () => {
      expect(
        changeCliTokenInput.safeParse({ id: 'ci-token', revision: VALID_UUID, action: 'delete' })
          .success
      ).toBe(false);
      expect(
        changeCliTokenInput.safeParse({ id: 'ci-token', revision: 'not-a-uuid', action: 'revoke' })
          .success
      ).toBe(false);
      expect(
        changeCliTokenInput.safeParse({
          id: 'ci-token',
          revision: VALID_UUID,
          action: 'rotate',
          force: true,
        }).success
      ).toBe(false);
    });
  });

  describe('cliTokenMetadata and cliTokenList', () => {
    it('defaults omitted permissions to read and validates token list shape', () => {
      const parsed = cliTokenMetadata.parse({
        id: 'tok-1',
        name: 'tok-1',
        revision: VALID_UUID,
        createdAt: VALID_ISO,
        expiresAt: VALID_ISO,
        lifetimeDays: 30,
        status: 'active',
      });
      expect(parsed.permissions).toEqual(['read']);

      expect(
        cliTokenList.parse({
          tokens: [parsed],
          environmentToken: null,
        })
      ).toEqual({ tokens: [parsed], environmentToken: null });

      expect(
        cliTokenList.parse({
          tokens: [],
          environmentToken: { expiresAt: VALID_ISO, status: 'expired' },
        }).environmentToken?.status
      ).toBe('expired');
    });

    it('rejects invalid timestamps and statuses', () => {
      expect(
        cliTokenMetadata.safeParse({
          id: 'tok-1',
          name: 'tok-1',
          revision: VALID_UUID,
          createdAt: 'not-a-date',
          expiresAt: VALID_ISO,
          lifetimeDays: 30,
          status: 'active',
        }).success
      ).toBe(false);
      expect(
        cliTokenMetadata.safeParse({
          id: 'tok-1',
          name: 'tok-1',
          revision: VALID_UUID,
          createdAt: VALID_ISO,
          expiresAt: VALID_ISO,
          lifetimeDays: 30,
          status: 'pending',
        }).success
      ).toBe(false);
    });
  });

  describe('device login schemas and patterns', () => {
    it('excludes ambiguous characters 0, 1, I, and O from CLI_USER_CODE_ALPHABET', () => {
      for (const ambiguous of ['0', '1', 'I', 'O']) {
        expect(CLI_USER_CODE_ALPHABET).not.toContain(ambiguous);
      }
    });

    it('trims and uppercases valid user codes and rejects invalid formats', () => {
      expect(cliUserCode.parse('  abc-234  ')).toBe('ABC-234');
      expect(cliUserCode.safeParse('ABC234').success).toBe(false);
      expect(cliUserCode.safeParse('AB0-234').success).toBe(false);
      expect(cliUserCode.safeParse('AB1-234').success).toBe(false);
      expect(cliUserCode.safeParse('AB-234').success).toBe(false);
      expect(cliUserCode.safeParse('ABCD-234').success).toBe(false);
    });

    it('validates approveCliDeviceInput, denyCliDeviceInput, and CLI_DEVICE_CODE_PATTERN', () => {
      expect(
        approveCliDeviceInput.parse({
          userCode: 'ab2-cd9',
          name: 'laptop',
          lifetimeDays: 30,
          permissions: ['execute', 'read'],
        })
      ).toEqual({
        userCode: 'AB2-CD9',
        name: 'laptop',
        lifetimeDays: 30,
        permissions: ['read', 'execute'],
      });
      expect(denyCliDeviceInput.parse({ userCode: 'ab2-cd9' })).toEqual({ userCode: 'AB2-CD9' });
      expect(denyCliDeviceInput.safeParse({ userCode: 'AB2-CD9', extra: 1 }).success).toBe(false);

      expect(CLI_DEVICE_CODE_PATTERN.test('A'.repeat(43))).toBe(true);
      expect(CLI_DEVICE_CODE_PATTERN.test('abc_123-' + 'Z'.repeat(35))).toBe(true);
      expect(CLI_DEVICE_CODE_PATTERN.test('A'.repeat(42))).toBe(false);
      expect(CLI_DEVICE_CODE_PATTERN.test('A'.repeat(44))).toBe(false);
      expect(CLI_DEVICE_CODE_PATTERN.test('A'.repeat(42) + '=')).toBe(false);
    });

    it('validates cliDeviceLoginMetadata states and nullable fields', () => {
      expect(
        cliDeviceLoginMetadata.parse({
          state: 'pending',
          userCode: 'AB2-CD9',
          tokenName: null,
          createdAt: VALID_ISO,
          expiresAt: VALID_ISO,
          approvedAt: null,
        }).state
      ).toBe('pending');
      expect(
        cliDeviceLoginMetadata.parse({
          state: 'approved',
          userCode: 'AB2-CD9',
          tokenName: 'laptop',
          createdAt: VALID_ISO,
          expiresAt: VALID_ISO,
          approvedAt: VALID_ISO,
        }).tokenName
      ).toBe('laptop');
      expect(
        cliDeviceLoginMetadata.safeParse({
          state: 'unknown',
          userCode: 'AB2-CD9',
          tokenName: null,
          createdAt: VALID_ISO,
          expiresAt: VALID_ISO,
          approvedAt: null,
        }).success
      ).toBe(false);
    });
  });
});
