import { describe, expect, it } from 'vitest';
import { isLoopbackBaseUrl, wahaBaseUrlSchema } from './url';

describe('isLoopbackBaseUrl', () => {
  it.each([
    ['http://127.0.0.1:3000', true],
    ['http://localhost:3000', true],
    ['http://[::1]:3000', true],
    ['http://waha.lan:3000', false],
    ['https://example.com', false],
    ['not a url', false],
  ] as const)('classifies %s as loopback=%s', (input, expected) => {
    expect(isLoopbackBaseUrl(input)).toBe(expected);
  });
});

describe('wahaBaseUrlSchema', () => {
  it.each(['http://waha.lan:3000', 'https://example.com/dashboard', 'HTTP://localhost:3000'])(
    'accepts an HTTP(S) base URL: %s',
    (input) => {
      expect(wahaBaseUrlSchema.safeParse(input).success).toBe(true);
    }
  );

  it.each([
    'file:///etc/passwd',
    'ws://localhost:3000',
    'javascript:alert(1)',
    'http://user:password@example.com',
    'https://example.com/path@other',
    'https://',
    `https://example.com/${'a'.repeat(500)}`,
  ])('rejects an unsafe or oversized base URL: %s', (input) => {
    expect(wahaBaseUrlSchema.safeParse(input).success).toBe(false);
  });
});
