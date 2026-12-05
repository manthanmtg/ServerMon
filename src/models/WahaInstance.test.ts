/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { WahaInstanceZodSchema, maskApiKey } from './WahaInstance';

describe('WahaInstanceZodSchema', () => {
  it('accepts a valid connect-mode instance', () => {
    const parsed = WahaInstanceZodSchema.parse({
      name: 'Primary',
      slug: 'primary',
      baseUrl: 'http://127.0.0.1:3000',
      apiKey: 'secret',
    });
    expect(parsed.enabled).toBe(true);
    expect(parsed.slug).toBe('primary');
  });

  it('rejects an invalid slug and missing apiKey', () => {
    expect(() =>
      WahaInstanceZodSchema.parse({ name: 'x', slug: 'Bad Slug!', baseUrl: 'http://x', apiKey: '' })
    ).toThrow();
  });

  it('rejects a baseUrl that is not a URL', () => {
    expect(() =>
      WahaInstanceZodSchema.parse({ name: 'x', slug: 'x', baseUrl: 'not a url', apiKey: 'k' })
    ).toThrow();
  });

  it.each(['file:///etc/passwd', 'ws://x', 'javascript:alert(1)', 'http://user:pass@host'])(
    'rejects unsafe baseUrl scheme or embedded credentials: %s',
    (baseUrl) => {
      expect(() =>
        WahaInstanceZodSchema.parse({ name: 'x', slug: 'x', baseUrl, apiKey: 'k' })
      ).toThrow();
    }
  );

  it('accepts http(s) baseUrls', () => {
    expect(() =>
      WahaInstanceZodSchema.parse({
        name: 'x',
        slug: 'x',
        baseUrl: 'http://127.0.0.1:3000',
        apiKey: 'k',
      })
    ).not.toThrow();
    expect(() =>
      WahaInstanceZodSchema.parse({
        name: 'x',
        slug: 'x',
        baseUrl: 'https://waha.example.com',
        apiKey: 'k',
      })
    ).not.toThrow();
  });

  it('rejects container names that could be parsed as docker flags', () => {
    expect(() =>
      WahaInstanceZodSchema.parse({
        name: 'x',
        slug: 'x',
        baseUrl: 'http://x',
        apiKey: 'k',
        containerName: '--volumes',
      })
    ).toThrow();
    expect(() =>
      WahaInstanceZodSchema.parse({
        name: 'x',
        slug: 'x',
        baseUrl: 'http://x',
        apiKey: 'k',
        containerName: 'servermon-waha-primary',
      })
    ).not.toThrow();
  });

  it('accepts a managed deployment sub-document', () => {
    const parsed = WahaInstanceZodSchema.parse({
      name: 'Deployed',
      slug: 'deployed',
      baseUrl: 'http://127.0.0.1:3001',
      apiKey: 'k',
      deployment: { managed: true, port: 3001, status: 'pending', logs: [] },
    });
    expect(parsed.deployment?.managed).toBe(true);
    expect(parsed.deployment?.status).toBe('pending');
  });
});

describe('maskApiKey', () => {
  it('keeps only the last 4 characters', () => {
    expect(maskApiKey('abcdefgh')).toBe('••••efgh');
  });
  it('masks short keys fully', () => {
    expect(maskApiKey('abc')).toBe('••••');
  });
});
