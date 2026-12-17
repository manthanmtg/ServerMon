import { describe, expect, it } from 'vitest';
import { isValidUpdateRunId, normalizeUpdateRunId } from './run-id';

describe('update run IDs', () => {
  const uuid = 'ABCDEF12-3456-7890-ABCD-1234567890EF';

  it('accepts UUIDs regardless of case and normalizes them to lowercase', () => {
    expect(isValidUpdateRunId(uuid)).toBe(true);
    expect(normalizeUpdateRunId(uuid)).toBe(uuid.toLowerCase());
  });

  it('preserves legacy numeric IDs, including leading zeros', () => {
    expect(normalizeUpdateRunId('000123')).toBe('000123');
  });

  it('accepts numeric IDs up to 20 digits', () => {
    expect(isValidUpdateRunId('1'.repeat(20))).toBe(true);
    expect(isValidUpdateRunId('1'.repeat(21))).toBe(false);
  });

  it('trims whitespace during normalization but not validation', () => {
    expect(isValidUpdateRunId(' 123 ')).toBe(false);
    expect(normalizeUpdateRunId(' 123 ')).toBe('123');
  });

  it('only removes the legacy prefix when explicitly allowed', () => {
    expect(normalizeUpdateRunId('servermon_update_123')).toBeNull();
    expect(normalizeUpdateRunId(' servermon_update_123 ', { allowPrefix: true })).toBe('123');
  });

  it('rejects malformed and unsafe identifiers', () => {
    for (const id of ['', '../123', '123/456', '123-456', `${uuid}extra`, 'servermon_update_']) {
      expect(normalizeUpdateRunId(id, { allowPrefix: true })).toBeNull();
    }
  });
});

describe('update run ID boundary cases', () => {
  it('accepts and normalizes a prefixed uppercase UUID', () => {
    expect(
      normalizeUpdateRunId('servermon_update_ABCDEF12-3456-7890-ABCD-1234567890EF', {
        allowPrefix: true,
      })
    ).toBe('abcdef12-3456-7890-abcd-1234567890ef');
  });

  it('rejects repeated prefixes even when prefixes are allowed', () => {
    expect(
      normalizeUpdateRunId('servermon_update_servermon_update_123', { allowPrefix: true })
    ).toBeNull();
  });

  it('rejects a prefix with different capitalization', () => {
    expect(normalizeUpdateRunId('SERVERMON_UPDATE_123', { allowPrefix: true })).toBeNull();
  });

  it('rejects non-ASCII and signed numeric IDs', () => {
    for (const id of ['１２３', '+123', '-123', '1.0']) {
      expect(isValidUpdateRunId(id)).toBe(false);
      expect(normalizeUpdateRunId(id)).toBeNull();
    }
  });

  it('rejects UUIDs with invalid characters or misplaced separators', () => {
    for (const id of [
      'gbcdef12-3456-7890-abcd-1234567890ef',
      'abcdef123-456-7890-abcd-1234567890ef',
      'abcdef12_3456_7890_abcd_1234567890ef',
    ]) {
      expect(isValidUpdateRunId(id)).toBe(false);
      expect(normalizeUpdateRunId(id)).toBeNull();
    }
  });
});
