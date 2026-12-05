import { describe, expect, it } from 'vitest';
import { isLoopbackBaseUrl } from './url';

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
