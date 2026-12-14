/** @vitest-environment node */
import { execFile } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockWarn } = vi.hoisted(() => ({
  mockWarn: vi.fn(),
}));

vi.mock('node:child_process', () => ({
  execFile: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: mockWarn,
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

import { buildFirewallChecks, firewallService, parseUfwStatus } from './service';
import type { FirewallSnapshot } from '@/modules/firewall/types';

const activeUfw = `Status: active
Logging: on (low)
Default: deny (incoming), allow (outgoing), disabled (routed)
New profiles: skip

To                         Action      From
--                         ------      ----
22/tcp                     LIMIT IN    Anywhere
80/tcp                     ALLOW IN    Anywhere
5432/tcp                   ALLOW IN    10.0.0.0/8
443/tcp (v6)               ALLOW IN    Anywhere (v6)
`;

describe('parseUfwStatus', () => {
  it('parses active UFW defaults and rule posture', () => {
    const snapshot = parseUfwStatus(activeUfw, '2026-05-16T00:00:00.000Z');

    expect(snapshot.available).toBe(true);
    expect(snapshot.enabled).toBe(true);
    expect(snapshot.defaultIncoming).toBe('deny');
    expect(snapshot.defaultOutgoing).toBe('allow');
    expect(snapshot.defaultRouted).toBe('disabled');
    expect(snapshot.summary.rulesCount).toBe(4);
    expect(snapshot.summary.allowCount).toBe(3);
    expect(snapshot.summary.limitCount).toBe(1);
    expect(snapshot.summary.ipv6Rules).toBe(1);
    expect(snapshot.rules[0]).toMatchObject({
      action: 'limit',
      direction: 'in',
      protocol: 'tcp',
      port: '22',
      from: 'Anywhere',
      addressFamily: 'ipv4',
    });
    expect(snapshot.rules[2]).toMatchObject({
      port: '5432',
      from: '10.0.0.0/8',
      addressFamily: 'any',
    });
    expect(snapshot.rules[3]).toMatchObject({
      port: '443',
      addressFamily: 'ipv6',
    });
  });

  it('parses deny, reject, out/any directions, udp/any protocols, and port ranges', () => {
    const raw = `Status: active
Default: reject (incoming), allow (outgoing), deny (routed)

To                         Action      From
--                         ------      ----
60000:61000/udp            ALLOW OUT   Anywhere
80,443/tcp                 DENY IN     192.168.1.0/24
OpenSSH (v6)               REJECT      Anywhere (v6)
25                         CUSTOM allow  Anywhere
incomplete-line-only-2-cols ALLOW IN
`;
    const snapshot = parseUfwStatus(raw, '2026-05-16T00:00:00.000Z');

    expect(snapshot.defaultIncoming).toBe('reject');
    expect(snapshot.defaultRouted).toBe('deny');
    expect(snapshot.summary.rulesCount).toBe(4);
    expect(snapshot.summary.allowCount).toBe(1);
    expect(snapshot.summary.denyCount).toBe(1);
    expect(snapshot.summary.rejectCount).toBe(1);
    expect(snapshot.summary.ipv6Rules).toBe(1);

    expect(snapshot.rules[0]).toMatchObject({
      id: 'ufw-1',
      action: 'allow',
      direction: 'out',
      protocol: 'udp',
      port: '60000:61000',
      addressFamily: 'ipv4',
    });
    expect(snapshot.rules[1]).toMatchObject({
      id: 'ufw-2',
      action: 'deny',
      direction: 'in',
      protocol: 'tcp',
      port: '80,443',
      addressFamily: 'any',
    });
    expect(snapshot.rules[2]).toMatchObject({
      id: 'ufw-3',
      action: 'reject',
      direction: 'any',
      protocol: 'any',
      port: 'OpenSSH',
      addressFamily: 'ipv6',
    });
    expect(snapshot.rules[3]).toMatchObject({
      id: 'ufw-4',
      action: 'unknown',
      direction: 'any',
      protocol: 'any',
      port: '25',
    });
  });

  it('handles inactive status and missing defaults', () => {
    const snapshot = parseUfwStatus('Status: inactive\n', '2026-05-16T00:00:00.000Z');

    expect(snapshot.available).toBe(true);
    expect(snapshot.enabled).toBe(false);
    expect(snapshot.defaultIncoming).toBe('');
    expect(snapshot.defaultOutgoing).toBe('');
    expect(snapshot.defaultRouted).toBe('');
    expect(snapshot.summary.rulesCount).toBe(0);
    expect(snapshot.summary.healthScore).toBe(65);
  });

  it('penalizes permissive incoming default and clamps healthScore at zero', () => {
    const snapshot = parseUfwStatus(
      `Status: active
Default: allow (incoming), allow (outgoing), disabled (routed)

To                         Action      From
--                         ------      ----
22/tcp                     ALLOW IN    Anywhere
3306/tcp                   ALLOW IN    Anywhere
5432/tcp                   ALLOW       any
6379/tcp                   ALLOW IN    Anywhere (v6)
9200/tcp                   ALLOW IN    Anywhere
27017/tcp                  ALLOW IN    Anywhere
22/tcp                     ALLOW IN    Anywhere (v6)
`,
      '2026-05-16T00:00:00.000Z'
    );

    expect(snapshot.summary.exposedWellKnownCount).toBe(7);
    expect(snapshot.summary.healthScore).toBe(0);

    const sensitiveCheck = snapshot.checks.find((c) => c.id === 'sensitive-port-exposure');
    expect(sensitiveCheck?.status).toBe('fail');
    expect(sensitiveCheck?.details).toContain('SSH');
    expect(sensitiveCheck?.details).toContain('MySQL');
    expect(sensitiveCheck?.details).toContain('PostgreSQL');
    expect(sensitiveCheck?.details).toContain('Redis');
    expect(sensitiveCheck?.details).toContain('Elasticsearch');
    expect(sensitiveCheck?.details).toContain('MongoDB');
  });

  it('does not flag sensitive ports when restricted to a subnet or outbound only', () => {
    const snapshot = parseUfwStatus(
      `Status: active
Default: deny (incoming), allow (outgoing), disabled (routed)

To                         Action      From
--                         ------      ----
22/tcp                     ALLOW OUT   Anywhere
3306/tcp                   ALLOW IN    10.20.0.0/16
5432/tcp                   DENY IN     Anywhere
`,
      '2026-05-16T00:00:00.000Z'
    );

    expect(snapshot.summary.exposedWellKnownCount).toBe(0);
    expect(snapshot.summary.healthScore).toBe(100);
    expect(snapshot.checks.find((c) => c.id === 'sensitive-port-exposure')?.status).toBe('pass');
  });

  it('flags globally exposed sensitive ports in checks', () => {
    const snapshot = parseUfwStatus(
      `Status: active
Default: deny (incoming), allow (outgoing), disabled (routed)

To                         Action      From
--                         ------      ----
6379/tcp                   ALLOW IN    Anywhere
`,
      '2026-05-16T00:00:00.000Z'
    );

    const checks = buildFirewallChecks(snapshot);
    expect(checks.some((check) => check.id === 'sensitive-port-exposure')).toBe(true);
    expect(checks.find((check) => check.id === 'sensitive-port-exposure')?.status).toBe('fail');
    expect(snapshot.summary.exposedWellKnownCount).toBe(1);
    expect(snapshot.summary.healthScore).toBeLessThan(90);
  });
});

describe('buildFirewallChecks', () => {
  it('reports warning/info checks when no firewall backend is available', () => {
    const unavailable: FirewallSnapshot = {
      timestamp: '2026-05-16T00:00:00.000Z',
      source: 'mock',
      backend: 'none',
      available: false,
      enabled: false,
      defaultIncoming: '',
      defaultOutgoing: '',
      defaultRouted: '',
      rules: [],
      checks: [],
      summary: {
        rulesCount: 0,
        allowCount: 0,
        denyCount: 0,
        rejectCount: 0,
        limitCount: 0,
        ipv6Rules: 0,
        exposedWellKnownCount: 0,
        healthScore: 55,
      },
    };

    const checks = buildFirewallChecks(unavailable);
    expect(checks.find((c) => c.id === 'firewall-active')).toMatchObject({
      status: 'warn',
      details: 'No supported firewall backend was detected.',
    });
    expect(checks.find((c) => c.id === 'default-incoming-policy')).toMatchObject({
      status: 'warn',
      details: 'Incoming policy could not be detected.',
    });
    expect(checks.find((c) => c.id === 'limited-rules-present')?.status).toBe('info');
  });

  it('reports inactive backend as fail and permissive incoming policy as warn', () => {
    const snapshot = parseUfwStatus(
      `Status: inactive
Default: allow (incoming), allow (outgoing), disabled (routed)
`,
      '2026-05-16T00:00:00.000Z'
    );

    expect(snapshot.checks.find((c) => c.id === 'firewall-active')).toMatchObject({
      status: 'fail',
      details: 'UFW is installed but inactive.',
    });
    expect(snapshot.checks.find((c) => c.id === 'default-incoming-policy')).toMatchObject({
      status: 'warn',
      details: 'Incoming policy is allow.',
    });
    expect(snapshot.checks.find((c) => c.id === 'limited-rules-present')).toMatchObject({
      status: 'info',
    });
  });
});

describe('firewallService.getSnapshot', () => {
  const originalPlatform = process.platform;
  const originalMockEnv = process.env.SERVERMON_FIREWALL_MOCK;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.SERVERMON_FIREWALL_MOCK;
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
    if (originalMockEnv === undefined) {
      delete process.env.SERVERMON_FIREWALL_MOCK;
    } else {
      process.env.SERVERMON_FIREWALL_MOCK = originalMockEnv;
    }
  });

  it('returns mock snapshot when SERVERMON_FIREWALL_MOCK is enabled', async () => {
    process.env.SERVERMON_FIREWALL_MOCK = '1';

    const snapshot = await firewallService.getSnapshot();

    expect(snapshot.available).toBe(true);
    expect(snapshot.enabled).toBe(true);
    expect(snapshot.backend).toBe('ufw');
    expect(snapshot.summary.rulesCount).toBe(4);
    expect(snapshot.summary.limitCount).toBe(1);
    expect(execFile).not.toHaveBeenCalled();
  });

  it('returns unavailable snapshot on non-linux platforms', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });

    const snapshot = await firewallService.getSnapshot();

    expect(snapshot).toMatchObject({
      source: 'mock',
      backend: 'none',
      available: false,
      enabled: false,
      summary: {
        rulesCount: 0,
        healthScore: 55,
      },
    });
    expect(execFile).not.toHaveBeenCalled();
  });

  it('executes ufw status verbose on linux and parses stdout', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    vi.mocked(execFile).mockImplementation((_cmd, _args, _opts, cb) => {
      const callback = typeof _opts === 'function' ? _opts : cb;
      callback?.(null, { stdout: activeUfw, stderr: '' } as unknown as string, '');
      return {} as never;
    });

    const snapshot = await firewallService.getSnapshot();

    expect(execFile).toHaveBeenCalledWith(
      'ufw',
      ['status', 'verbose'],
      expect.objectContaining({ timeout: 10000 }),
      expect.any(Function)
    );
    expect(snapshot.source).toBe('live');
    expect(snapshot.available).toBe(true);
    expect(snapshot.summary.rulesCount).toBe(4);
  });

  it('falls back to error.stdout when ufw exits non-zero with stdout output', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    vi.mocked(execFile).mockImplementation((_cmd, _args, _opts, cb) => {
      const callback = typeof _opts === 'function' ? _opts : cb;
      const err = Object.assign(new Error('ufw exited with code 1'), {
        stdout: 'Status: inactive\n',
      });
      callback?.(err, '', '');
      return {} as never;
    });

    const snapshot = await firewallService.getSnapshot();

    expect(snapshot.available).toBe(true);
    expect(snapshot.enabled).toBe(false);
    expect(mockWarn).not.toHaveBeenCalled();
  });

  it('logs a warning and returns unavailable snapshot when ufw fails without stdout', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    const failure = new Error('spawn ufw ENOENT');
    vi.mocked(execFile).mockImplementation((_cmd, _args, _opts, cb) => {
      const callback = typeof _opts === 'function' ? _opts : cb;
      callback?.(failure, '', '');
      return {} as never;
    });

    const snapshot = await firewallService.getSnapshot();

    expect(mockWarn).toHaveBeenCalledWith('Failed to read UFW status', failure);
    expect(snapshot.available).toBe(false);
    expect(snapshot.backend).toBe('none');
    expect(snapshot.source).toBe('mock');
  });
});
