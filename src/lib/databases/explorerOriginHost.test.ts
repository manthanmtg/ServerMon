import { afterEach, describe, expect, it, vi } from 'vitest';
import { explorerOrigins, isolatedHost } from './explorerOriginHost';

const configure = (explorer: string, app: string) => {
  vi.stubEnv('SERVERMON_DATABASE_EXPLORER_ORIGIN', explorer);
  vi.stubEnv('SERVERMON_DATABASE_APP_ORIGIN', app);
};

afterEach(() => vi.unstubAllEnvs());

describe('database explorer origin isolation', () => {
  it('accepts distinct HTTPS origins and preserves ports', () => {
    configure('https://*.tools.example.net:8443', 'https://hub.example.com:9443');
    expect(explorerOrigins()).toEqual({
      app: 'https://hub.example.com:9443',
      hub: 'hub.example.com:9443',
      suffix: '.tools.example.net:8443',
    });
  });

  it('rejects missing configuration', () => {
    vi.stubEnv('SERVERMON_DATABASE_EXPLORER_ORIGIN', undefined);
    vi.stubEnv('SERVERMON_DATABASE_APP_ORIGIN', undefined);
    expect(explorerOrigins()).toBeUndefined();
    expect(isolatedHost(`${'a'.repeat(32)}.tools.example.net`)).toBe(false);
  });

  it.each([
    ['http://*.tools.example.net', 'https://hub.example.com'],
    ['https://tools.example.net', 'https://hub.example.com'],
    ['https://*.tools.example.net/path', 'https://hub.example.com'],
    ['https://*.tools.example.net', 'http://hub.example.com'],
    ['https://*.tools.example.net', 'https://hub.example.com/path'],
    ['https://*.tools.example.net', 'https://tools.example.net'],
    ['https://*.tools.example.net', 'https://hub.tools.example.net'],
    ['https://*.tools.example.net', 'https://example.net'],
    ['https://*.tools.example.net', 'https://[invalid'],
  ])('rejects unsafe or invalid origins %s and %s', (explorer, app) => {
    configure(explorer, app);
    expect(explorerOrigins()).toBeUndefined();
  });

  it('accepts only a 32-character lowercase hex session on the configured host and port', () => {
    configure('https://*.tools.example.net:8443', 'https://hub.example.com');
    expect(isolatedHost(`${'a1'.repeat(16)}.tools.example.net:8443`)).toBe(true);
    expect(isolatedHost(`${'a'.repeat(31)}.tools.example.net:8443`)).toBe(false);
    expect(isolatedHost(`${'A'.repeat(32)}.tools.example.net:8443`)).toBe(false);
    expect(isolatedHost(`${'g'.repeat(32)}.tools.example.net:8443`)).toBe(false);
    expect(isolatedHost(`${'a'.repeat(32)}.tools.example.net`)).toBe(false);
    expect(isolatedHost(`${'a'.repeat(32)}.tools.example.net:8443.evil.com`)).toBe(false);
  });
});
