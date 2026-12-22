import { describe, expect, it } from 'vitest';
import { advertised, configSchema, configuration, prefix, providerEnvironment } from './config';

const validBase = {
  app: 'https://servermon.example.com',
  client: 'https://orca.example.com',
  owner: '507f1f77bcf86cd799439011',
  user: 'orca',
  mode: 'external' as const,
  port: 6768,
  gateway: 8919,
};

const validEnv = {
  NODE_ENV: 'test' as const,
  NEXT_PUBLIC_SERVERMON_ORCA: '1',
  JWT_SECRET: 'a'.repeat(32),
  SERVERMON_ORIGIN: validBase.app,
  ORCA_ORIGIN: validBase.client,
  ORCA_OWNER_ID: validBase.owner,
  ORCA_USER: validBase.user,
};

describe('configSchema', () => {
  it('accepts a valid external configuration', () => {
    expect(configSchema.parse(validBase)).toEqual(validBase);
  });

  it('accepts a valid managed configuration with optional paths', () => {
    const input = {
      ...validBase,
      mode: 'managed' as const,
      executable: '/usr/local/bin/orca',
      profile: '/var/lib/orca/profile',
      codexHome: '/var/lib/orca/.codex',
      claudeConfig: '/var/lib/orca/.claude',
      xdgData: '/var/lib/orca/share',
    };
    expect(configSchema.parse(input)).toEqual(input);
  });

  it('coerces string ports within the allowed range', () => {
    const parsed = configSchema.parse({ ...validBase, port: '7000', gateway: '9000' });
    expect(parsed.port).toBe(7000);
    expect(parsed.gateway).toBe(9000);
  });

  it.each([
    'http://orca.example.com',
    'https://orca.example.com/',
    'https://orca.example.com/path',
    'https://Orca.example.com',
    'not-a-url',
  ])('rejects invalid origin %s', (origin) => {
    expect(configSchema.safeParse({ ...validBase, client: origin }).success).toBe(false);
    expect(configSchema.safeParse({ ...validBase, app: origin }).success).toBe(false);
  });

  it('rejects identical app and client hostnames even on different ports', () => {
    const result = configSchema.safeParse({
      ...validBase,
      app: 'https://shared.example.com:8443',
      client: 'https://shared.example.com:9443',
    });
    expect(result.success).toBe(false);
  });

  it('rejects identical or out-of-range ports', () => {
    expect(configSchema.safeParse({ ...validBase, port: 8919, gateway: 8919 }).success).toBe(false);
    expect(configSchema.safeParse({ ...validBase, port: 1023 }).success).toBe(false);
    expect(configSchema.safeParse({ ...validBase, gateway: 65536 }).success).toBe(false);
    expect(configSchema.safeParse({ ...validBase, port: 6768.5 }).success).toBe(false);
  });

  it('rejects invalid owner ids and unix usernames', () => {
    expect(configSchema.safeParse({ ...validBase, owner: '507f1f77' }).success).toBe(false);
    expect(
      configSchema.safeParse({ ...validBase, owner: '507F1F77BCF86CD799439011' }).success
    ).toBe(false);
    expect(configSchema.safeParse({ ...validBase, user: 'BadUser' }).success).toBe(false);
    expect(configSchema.safeParse({ ...validBase, user: '1user' }).success).toBe(false);
  });

  it.each(['relative/path', '/var/lib/../etc/passwd', '/var/lib/has space', '/opt/a;b'])(
    'rejects unsafe path %s',
    (unsafePath) => {
      expect(
        configSchema.safeParse({ ...validBase, mode: 'managed', executable: unsafePath }).success
      ).toBe(false);
    }
  );

  it.each(['codexHome', 'claudeConfig', 'xdgData'] as const)(
    'rejects %s in external mode',
    (field) => {
      expect(configSchema.safeParse({ ...validBase, [field]: '/var/lib/orca' }).success).toBe(
        false
      );
    }
  );

  it('accepts root only for guided managed default configuration without overrides', () => {
    const guidedRoot = { ...validBase, user: 'root', mode: 'managed' as const, guided: true };
    expect(configSchema.safeParse(guidedRoot).success).toBe(true);

    expect(configSchema.safeParse({ ...guidedRoot, guided: undefined }).success).toBe(false);
    expect(configSchema.safeParse({ ...guidedRoot, mode: 'external' }).success).toBe(false);
    expect(configSchema.safeParse({ ...guidedRoot, port: 7000 }).success).toBe(false);
    expect(configSchema.safeParse({ ...guidedRoot, gateway: 9000 }).success).toBe(false);
    expect(configSchema.safeParse({ ...guidedRoot, executable: '/usr/bin/orca' }).success).toBe(
      false
    );
  });
});

describe('configuration', () => {
  it('returns undefined when disabled or JWT_SECRET is too short', () => {
    expect(configuration({ ...validEnv, NEXT_PUBLIC_SERVERMON_ORCA: '0' })).toBeUndefined();
    expect(configuration({ ...validEnv, JWT_SECRET: undefined })).toBeUndefined();
    expect(configuration({ ...validEnv, JWT_SECRET: 'a'.repeat(31) })).toBeUndefined();
  });

  it('parses defaults from environment variables', () => {
    expect(configuration(validEnv)).toEqual(validBase);
  });

  it('parses managed mode overrides and returns undefined for invalid env', () => {
    const parsed = configuration({
      ...validEnv,
      ORCA_MODE: 'managed',
      ORCA_PORT: '7100',
      ORCA_GATEWAY_PORT: '9100',
      ORCA_EXECUTABLE: '/opt/orca/bin/orca',
      ORCA_PROFILE: '/opt/orca/profile',
      ORCA_CODEX_HOME: '/opt/orca/codex',
      ORCA_CLAUDE_CONFIG_DIR: '/opt/orca/claude',
      ORCA_XDG_DATA_HOME: '/opt/orca/data',
    });
    expect(parsed).toEqual({
      ...validBase,
      mode: 'managed',
      port: 7100,
      gateway: 9100,
      executable: '/opt/orca/bin/orca',
      profile: '/opt/orca/profile',
      codexHome: '/opt/orca/codex',
      claudeConfig: '/opt/orca/claude',
      xdgData: '/opt/orca/data',
    });
    expect(configuration({ ...validEnv, ORCA_ORIGIN: 'http://insecure.example.com' })).toBe(
      undefined
    );
  });
});

describe('providerEnvironment and advertised', () => {
  it('maps only configured provider directories', () => {
    expect(providerEnvironment(validBase)).toEqual({});
    expect(
      providerEnvironment({
        ...validBase,
        mode: 'managed',
        codexHome: '/opt/orca/codex',
        claudeConfig: '/opt/orca/claude',
        xdgData: '/opt/orca/data',
      })
    ).toEqual({
      CODEX_HOME: '/opt/orca/codex',
      CLAUDE_CONFIG_DIR: '/opt/orca/claude',
      XDG_DATA_HOME: '/opt/orca/data',
    });
  });

  it('advertises the client websocket endpoint under the orca prefix', () => {
    expect(advertised(validBase)).toBe(`wss://orca.example.com${prefix}`);
    expect(advertised({ ...validBase, client: 'https://orca.example.com:8443' })).toBe(
      `wss://orca.example.com:8443${prefix}`
    );
  });
});
