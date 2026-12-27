/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { clampServiceLogLines, isValidServiceName } from './validation';

describe('services validation', () => {
  describe('isValidServiceName', () => {
    it.each([
      'nginx',
      'apache2',
      'php8.3-fpm',
      'user@1000',
      'getty@tty1',
      'systemd-fsck@dev-disk-by\\x2duuid-1234',
      'dbus-org.freedesktop.nm-dispatcher',
      '_custom',
      'a'.repeat(248),
    ])('accepts valid systemd unit name %s', (name) => {
      expect(isValidServiceName(name)).toBe(true);
    });

    it.each([
      '',
      '-nginx',
      '--root=/tmp',
      '.hidden',
      '..',
      'foo..bar',
      'foo/bar',
      'nginx*',
      'nginx?',
      'nginx[0]',
      'nginx;id',
      'nginx bar',
      'nginx\n',
      'nginx\0',
      '@instance',
      'a'.repeat(249),
    ])('rejects invalid systemd unit name %j', (name) => {
      expect(isValidServiceName(name)).toBe(false);
    });
  });

  describe('clampServiceLogLines', () => {
    it('returns fallback for null, empty, non-finite, zero, or negative inputs', () => {
      expect(clampServiceLogLines(null, 50)).toBe(50);
      expect(clampServiceLogLines('', 50)).toBe(50);
      expect(clampServiceLogLines('   ', 50)).toBe(50);
      expect(clampServiceLogLines('abc', 50)).toBe(50);
      expect(clampServiceLogLines('0', 50)).toBe(50);
      expect(clampServiceLogLines('-10', 50)).toBe(50);
      expect(clampServiceLogLines('Infinity', 50)).toBe(50);
    });

    it('floors positive values and caps at 500', () => {
      expect(clampServiceLogLines('12.9', 50)).toBe(12);
      expect(clampServiceLogLines('100', 50)).toBe(100);
      expect(clampServiceLogLines('1000', 50)).toBe(500);
    });
  });
});
