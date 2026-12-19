/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { configuration, advertised, entry, providerEnvironment } from './config';
import { journalFacts, parseListener, compatible } from './runtime';

const env = {
  NODE_ENV: 'test' as const,
  NEXT_PUBLIC_SERVERMON_ORCA: '1',
  JWT_SECRET: 'x'.repeat(36),
  SERVERMON_ORIGIN: 'https://app.example.org',
  ORCA_ORIGIN: 'https://orca.example.org',
  ORCA_OWNER_ID: '1'.repeat(24),
  ORCA_USER: 'fixture',
};
describe('Orca configuration', () => {
  it('defaults to an external loopback runtime with distinct web and proxy ports', () => {
    const c = configuration(env)!;
    expect(c).toMatchObject({ mode: 'external', port: 6768, gateway: 8919 });
    expect(advertised(c)).toBe('wss://orca.example.org/orca/client');
  });
  it.each([
    { ORCA_MODE: 'managed', ORCA_CODEX_HOME: '/tmp/a\nExecStart=/bin/false' },
    { ORCA_MODE: 'managed', ORCA_CLAUDE_CONFIG_DIR: '/tmp/../etc' },
    { ORCA_MODE: 'managed', ORCA_XDG_DATA_HOME: '/tmp/%h' },
    { ORCA_CODEX_HOME: '/external' },
    { NEXT_PUBLIC_SERVERMON_ORCA: '0' },
    { ORCA_ORIGIN: 'https://app.example.org:1234' },
    { ORCA_ORIGIN: 'http://orca.example.org' },
    { SERVERMON_ORIGIN: 'bad' },
    { ORCA_ORIGIN: 'https://orca.example.org/' + entry },
    { ORCA_PORT: '8919' },
    { ORCA_PORT: '80' },
    { ORCA_USER: 'root' },
    { ORCA_EXECUTABLE: '../bin/orca' },
    { ORCA_USER: 'a;whoami' },
    { ORCA_PROFILE: '/home/../var' },
    { ORCA_OWNER_ID: '' },
    { JWT_SECRET: '' },
  ])('rejects unsafe or missing settings %o', (overrides) => {
    expect(configuration({ ...env, ...overrides })).toBeUndefined();
  });
  it('passes only explicit managed provider homes, never ambient ServerMon paths', () => {
    expect(providerEnvironment(configuration({ ...env, CODEX_HOME: '/private' })!)).toEqual({});
    const c = configuration({
      ...env,
      ORCA_MODE: 'managed',
      ORCA_CODEX_HOME: '/fixture/a',
      ORCA_CLAUDE_CONFIG_DIR: '/fixture/b',
      ORCA_XDG_DATA_HOME: '/fixture/c',
    });
    expect(providerEnvironment(c!)).toEqual({
      CODEX_HOME: '/fixture/a',
      CLAUDE_CONFIG_DIR: '/fixture/b',
      XDG_DATA_HOME: '/fixture/c',
    });
  });
  it('requires one non-public listener with the expected UID', () => {
    const listener = 'p2345\nu1010\nf12\nn127.0.0.1:6768\n';
    expect(parseListener(listener, 6768, 1010)).toEqual(2345);
    for (const raw of [
      listener + listener,
      listener.replace('127.0.0.1', '*'),
      listener.replace('1010', '0'),
      listener.replace('6768', '9876'),
    ])
      expect(() => parseListener(raw, 6768, 1010)).toThrow('Port conflict');
    expect(compatible(Buffer.from('<title>Orca Web</title>'))).toBe(false);
  });
});
it('allows only fixed facts from bounded service logs', () => {
  const raw = [
    '[serve] running on orcad private-data',
    'orca://pair?code=private-data',
    'secret shell content',
    'Terminal daemon: live private-data',
  ]
    .map((MESSAGE) => JSON.stringify({ MESSAGE, __REALTIME_TIMESTAMP: '1797659900000000' }))
    .join('\n');
  const facts = journalFacts(raw);
  expect(facts).toHaveLength(2);
  expect(facts.join()).not.toMatch(/private-data|secret|pair/);
});
