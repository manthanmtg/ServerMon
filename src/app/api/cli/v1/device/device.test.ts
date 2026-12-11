/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as startRoute } from '@/app/api/cli/v1/device/start/route';
import { POST as pollRoute } from '@/app/api/cli/v1/device/poll/route';
import { POST as approveRoute } from '@/app/api/settings/cli-device/approve/route';
import { POST as denyRoute } from '@/app/api/settings/cli-device/deny/route';
import { CliError } from '@/lib/cli/contract';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  adminExists: vi.fn(),
  start: vi.fn(),
  poll: vi.fn(),
  approve: vi.fn(),
  deny: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/models/User', () => ({ default: { exists: mocks.adminExists } }));
vi.mock('@/lib/cli/device-login', () => ({
  DEVICE_POLL_INTERVAL_SECONDS: 3,
  startDeviceLogin: mocks.start,
  pollDeviceLogin: mocks.poll,
  approveDeviceLogin: mocks.approve,
  denyDeviceLogin: mocks.deny,
}));

const admin = { user: { id: '123456789012345678901234', role: 'admin' } };
const deviceCode = 'd'.repeat(43);

function jsonRequest(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('CLI device login API routes', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.session.mockResolvedValue(admin);
    mocks.adminExists.mockReturnValue({ read: vi.fn().mockResolvedValue({ _id: admin.user.id }) });
  });

  it('starts and polls device logins with CLI v1 envelopes', async () => {
    mocks.start.mockResolvedValue({
      userCode: 'ABC-234',
      metadata: {
        state: 'pending',
        userCode: 'ABC-234',
        tokenName: null,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        approvedAt: null,
      },
    });
    const started = await startRoute(
      jsonRequest(
        'https://servermon.example/api/cli/v1/device/start',
        { deviceCode, userCode: 'ABC-234' },
        { 'x-servermon-cli-version': '1' }
      )
    );
    expect(started.status).toBe(201);
    expect(started.headers.get('cache-control')).toBe('private, no-store');
    expect((await started.json()).data).toMatchObject({
      userCode: 'ABC-234',
      verificationPath: '/cli/device',
      intervalSeconds: 3,
    });

    const badVersion = await startRoute(
      jsonRequest(
        'https://servermon.example/api/cli/v1/device/start',
        { deviceCode },
        { 'x-servermon-cli-version': '99' }
      )
    );
    expect(badVersion.status).toBe(426);

    mocks.poll.mockResolvedValue({
      status: 'approved',
      token: 'servermon_pat_' + 't'.repeat(43),
      tokenName: 'remote-box',
      expiresAt: new Date().toISOString(),
    });
    const polled = await pollRoute(
      jsonRequest('https://servermon.example/api/cli/v1/device/poll', { deviceCode })
    );
    expect(polled.status).toBe(200);
    expect((await polled.json()).data).toMatchObject({
      status: 'approved',
      tokenName: 'remote-box',
    });
  });

  it('requires live admin browser sessions and enforces CSRF on approve and deny', async () => {
    mocks.session.mockResolvedValueOnce(null);
    expect(
      (
        await approveRoute(
          jsonRequest('https://servermon.example/api/settings/cli-device/approve', {})
        )
      ).status
    ).toBe(401);

    expect(
      (
        await approveRoute(
          jsonRequest(
            'https://servermon.example/api/settings/cli-device/approve',
            {},
            { authorization: 'Bearer bad' }
          )
        )
      ).status
    ).toBe(401);

    expect(
      (
        await denyRoute(
          jsonRequest(
            'https://servermon.example/api/settings/cli-device/deny',
            { userCode: 'ABC-234' },
            { 'sec-fetch-site': 'cross-site' }
          )
        )
      ).status
    ).toBe(403);

    mocks.approve.mockRejectedValueOnce(new CliError('RECORD_NOT_FOUND', 'Not found'));
    const missing = await approveRoute(
      jsonRequest('https://servermon.example/api/settings/cli-device/approve', {
        userCode: 'ABC-234',
        name: 'remote-box',
        lifetimeDays: 30,
        permissions: ['read'],
      })
    );
    expect(missing.status).toBe(404);
  });
});
