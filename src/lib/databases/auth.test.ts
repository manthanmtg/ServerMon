/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetSession = vi.fn();
const mockConnectDB = vi.fn();
const mockUserFindOne = vi.fn();

vi.mock('@/lib/session', () => ({
  getSession: () => mockGetSession(),
}));

vi.mock('@/lib/db', () => ({
  default: () => mockConnectDB(),
}));

vi.mock('@/models/User', () => ({
  default: {
    findOne: (...args: unknown[]) => mockUserFindOne(...args),
  },
}));

import { databaseActor } from './auth';
import { DatabaseFault } from './runtime';

const ADMIN_ID = 'a1b2c3d4e5f6a1b2c3d4e5f6';
const NOW_MS = Date.UTC(2026, 11, 29, 17, 40, 0);
const NOW_SEC = Math.floor(NOW_MS / 1000);

function mockActiveAdmin(doc: { _id: string } | null = { _id: ADMIN_ID }) {
  const lean = vi.fn().mockResolvedValue(doc);
  const select = vi.fn().mockReturnValue({ lean });
  mockUserFindOne.mockReturnValue({ select });
  return { select, lean };
}

function makeRequest(
  method = 'POST',
  headers: Record<string, string> = {},
  url = 'https://panel.example.com/api/modules/databases/123'
) {
  return new Request(url, { method, headers });
}

describe('databaseActor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    vi.unstubAllEnvs();
    delete process.env.SERVERMON_DATABASE_ACCESS;
    mockConnectDB.mockResolvedValue(undefined);
    mockGetSession.mockResolvedValue({
      user: { id: ADMIN_ID },
      auth_time: NOW_SEC - 60,
    });
    mockActiveAdmin();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('rejects unauthenticated requests when session is missing or throws', async () => {
    mockGetSession.mockResolvedValueOnce(null);
    await expect(databaseActor(makeRequest('GET'))).rejects.toMatchObject({
      name: 'Error',
      message: 'Sign in required',
      status: 401,
    });

    mockGetSession.mockRejectedValueOnce(new Error('invalid token'));
    await expect(databaseActor(makeRequest('GET'))).rejects.toMatchObject({
      message: 'Sign in required',
      status: 401,
    });
    expect(mockConnectDB).not.toHaveBeenCalled();
  });

  it('rejects malformed user ids that are not 24-character hex strings', async () => {
    mockGetSession.mockResolvedValueOnce({ user: { id: 'not-an-object-id' } });
    const err = await databaseActor(makeRequest('GET')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseFault);
    expect(err).toMatchObject({ message: 'Sign in required', status: 401 });
  });

  it('skips sec-fetch-site and origin checks for GET and HEAD requests', async () => {
    const crossSiteHeaders = {
      'sec-fetch-site': 'cross-site',
      origin: 'https://evil.example.com',
      host: 'panel.example.com',
    };

    await expect(databaseActor(makeRequest('GET', crossSiteHeaders))).resolves.toBe(ADMIN_ID);
    await expect(databaseActor(makeRequest('HEAD', crossSiteHeaders))).resolves.toBe(ADMIN_ID);
  });

  it('rejects cross-origin sec-fetch-site on mutating requests', async () => {
    await expect(
      databaseActor(makeRequest('POST', { 'sec-fetch-site': 'cross-site' }))
    ).rejects.toMatchObject({
      message: 'Cross-origin request refused',
      status: 403,
    });
    expect(mockConnectDB).not.toHaveBeenCalled();
  });

  it('allows same-origin and none sec-fetch-site on mutating requests', async () => {
    await expect(
      databaseActor(makeRequest('POST', { 'sec-fetch-site': 'same-origin' }))
    ).resolves.toBe(ADMIN_ID);
    await expect(databaseActor(makeRequest('DELETE', { 'sec-fetch-site': 'none' }))).resolves.toBe(
      ADMIN_ID
    );
  });

  it('validates origin header against host header or request url host on mutations', async () => {
    await expect(
      databaseActor(
        makeRequest('POST', {
          origin: 'https://evil.example.com',
          host: 'panel.example.com',
        })
      )
    ).rejects.toMatchObject({
      message: 'Invalid origin',
      status: 403,
    });

    await expect(
      databaseActor(
        makeRequest('POST', {
          origin: 'https://panel.example.com',
          host: 'panel.example.com',
        })
      )
    ).resolves.toBe(ADMIN_ID);

    await expect(
      databaseActor(
        makeRequest(
          'POST',
          { origin: 'https://other.example.com' },
          'https://panel.example.com/api/modules/databases/123'
        )
      )
    ).rejects.toMatchObject({
      message: 'Invalid origin',
      status: 403,
    });

    await expect(
      databaseActor(
        makeRequest(
          'POST',
          { origin: 'https://panel.example.com' },
          'https://panel.example.com/api/modules/databases/123'
        )
      )
    ).resolves.toBe(ADMIN_ID);
  });

  it('requires an active administrator record in the database', async () => {
    mockActiveAdmin(null);

    await expect(databaseActor(makeRequest('GET'))).rejects.toMatchObject({
      message: 'Active administrator required',
      status: 403,
    });
    expect(mockConnectDB).toHaveBeenCalledTimes(1);
    expect(mockUserFindOne).toHaveBeenCalledWith({
      _id: ADMIN_ID,
      isActive: true,
      role: 'admin',
    });
  });

  it('enforces configured SERVERMON_DATABASE_ACCESS view permission', async () => {
    vi.stubEnv('SERVERMON_DATABASE_ACCESS', JSON.stringify({ [ADMIN_ID]: ['operate'] }));
    await expect(databaseActor(makeRequest('GET'))).rejects.toMatchObject({
      message: 'Missing database permission for view',
      status: 403,
    });

    vi.stubEnv('SERVERMON_DATABASE_ACCESS', JSON.stringify({ [ADMIN_ID]: ['view'] }));
    await expect(databaseActor(makeRequest('GET'))).resolves.toBe(ADMIN_ID);

    vi.stubEnv('SERVERMON_DATABASE_ACCESS', '{invalid-json');
    await expect(databaseActor(makeRequest('GET'))).rejects.toMatchObject({
      message: 'Invalid database access policy',
      status: 503,
    });
  });

  it('enforces recent authentication window when recent is true', async () => {
    mockGetSession.mockResolvedValueOnce({ user: { id: ADMIN_ID } });
    await expect(databaseActor(makeRequest('GET'), true)).rejects.toMatchObject({
      message: 'Sign in again before changing sensitive settings',
      status: 403,
    });

    mockGetSession.mockResolvedValueOnce({ user: { id: ADMIN_ID }, auth_time: NOW_SEC + 1 });
    await expect(databaseActor(makeRequest('GET'), true)).rejects.toMatchObject({
      message: 'Sign in again before changing sensitive settings',
      status: 403,
    });

    mockGetSession.mockResolvedValueOnce({ user: { id: ADMIN_ID }, auth_time: NOW_SEC - 900 });
    await expect(databaseActor(makeRequest('GET'), true)).rejects.toMatchObject({
      message: 'Sign in again before changing sensitive settings',
      status: 403,
    });

    mockGetSession.mockResolvedValueOnce({ user: { id: ADMIN_ID }, auth_time: NOW_SEC - 899 });
    await expect(databaseActor(makeRequest('GET'), true)).resolves.toBe(ADMIN_ID);
  });
});
