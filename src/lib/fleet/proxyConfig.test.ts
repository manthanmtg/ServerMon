import { describe, expect, it } from 'vitest';
import { proxyConfig, proxyConfigKey } from './proxyConfig';

const rule = {
  name: 'web',
  type: 'http',
  localIp: '127.0.0.1',
  localPort: 3000,
  remotePort: 8080,
  subdomain: 'web',
  customDomains: ['example.com'],
  enabled: true,
};

describe('proxyConfig', () => {
  it('keeps editor fields while excluding runtime state', () => {
    const withRuntime = { ...rule, status: 'connected' };
    expect(proxyConfig(withRuntime)).toEqual(rule);
  });

  it('normalizes absent domains and an empty subdomain', () => {
    expect(proxyConfig({ ...rule, subdomain: '', customDomains: undefined })).toMatchObject({
      subdomain: undefined,
      customDomains: [],
    });
  });

  it('preserves disabled rules and zero ports', () => {
    expect(proxyConfig({ ...rule, localPort: 0, remotePort: 0, enabled: false })).toMatchObject({
      localPort: 0,
      remotePort: 0,
      enabled: false,
    });
  });
});

describe('proxyConfigKey', () => {
  it('produces an empty array key for no rules', () => {
    expect(proxyConfigKey([])).toBe('[]');
  });

  it('ignores runtime-only changes and equivalent optional values', () => {
    const first = { ...rule, subdomain: '', customDomains: undefined, status: 'connected' };
    const second = { ...rule, subdomain: undefined, customDomains: [], status: 'disconnected' };
    expect(proxyConfigKey([first])).toBe(proxyConfigKey([second]));
  });

  it('changes when editor values or rule order change', () => {
    const other = { ...rule, name: 'api' };
    expect(proxyConfigKey([rule])).not.toBe(proxyConfigKey([{ ...rule, enabled: false }]));
    expect(proxyConfigKey([rule, other])).not.toBe(proxyConfigKey([other, rule]));
  });
});
