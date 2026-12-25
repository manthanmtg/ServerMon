/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { authorizedAdminBrowser, noStoreJson } from './admin-auth';
import { CliError } from './contract';

const mocks = vi.hoisted(() => ({
  connectDB: vi.fn(),
  getSession: vi.fn(),
  exists: vi.fn(),
  read: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ default: mocks.connectDB }));
vi.mock('@/lib/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/models/User', () => ({ default: { exists: mocks.exists } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: mocks.logError }),
}));

const ADMIN_ID = '507f1f77bcf86cd799439011';

function makeRequest(headers: Record<string, string> = {}, method = 'POST') {
  return new Request('https://servermon.example.com/api/settings/cli-tokens', { method, headers });
}

describe('noStoreJson', () => {
  it('returns JSON with private no-store cache headers and default 200 status', async () => {
    const response = noStoreJson({ ok: true });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it('uses the provided HTTP status code', async () => {
    const response = noStoreJson({ error: 'Denied' }, 403);
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({ error: 'Denied' });
  });
});

describe('authorizedAdminBrowser', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.connectDB.mockResolvedValue(undefined);
    mocks.read.mockResolvedValue({ _id: ADMIN_ID });
    mocks.exists.mockReturnValue({ read: mocks.read });
    mocks.getSession.mockResolvedValue({ user: { id: ADMIN_ID, role: 'admin' } });
  });

  it('rejects requests carrying an authorization header without reading session or DB', async () => {
    const operation = vi.fn();
    const response = await authorizedAdminBrowser(
      makeRequest({ authorization: 'Bearer sm_token' }),
      operation
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({ error: 'Sign in through the browser.' });
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.connectDB).not.toHaveBeenCalled();
    expect(operation).not.toHaveBeenCalled();
  });

  it('rejects requests when no session is present', async () => {
    mocks.getSession.mockResolvedValue(null);
    const operation = vi.fn();
    const response = await authorizedAdminBrowser(makeRequest(), operation);
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: 'Sign in through the browser.' });
    expect(operation).not.toHaveBeenCalled();
  });

  it('treats session lookup errors as unauthenticated', async () => {
    mocks.getSession.mockRejectedValue(new Error('cookie parse failed'));
    const operation = vi.fn();
    const response = await authorizedAdminBrowser(makeRequest(), operation);
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: 'Sign in through the browser.' });
    expect(operation).not.toHaveBeenCalled();
  });

  it('rejects non-admin sessions with 403', async () => {
    mocks.getSession.mockResolvedValue({ user: { id: ADMIN_ID, role: 'viewer' } });
    const operation = vi.fn();
    const response = await authorizedAdminBrowser(makeRequest(), operation);
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: 'Administrator access is required.' });
    expect(mocks.connectDB).not.toHaveBeenCalled();
    expect(operation).not.toHaveBeenCalled();
  });

  it('rejects admin sessions with invalid user IDs', async () => {
    mocks.getSession.mockResolvedValue({ user: { id: 'not-an-object-id', role: 'admin' } });
    const operation = vi.fn();
    const response = await authorizedAdminBrowser(makeRequest(), operation);
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: 'Administrator access is required.' });
    expect(mocks.connectDB).not.toHaveBeenCalled();
    expect(operation).not.toHaveBeenCalled();
  });

  it.each(['same-site', 'cross-site'])(
    'rejects browser requests with sec-fetch-site=%s',
    async (site) => {
      const operation = vi.fn();
      const response = await authorizedAdminBrowser(
        makeRequest({ 'sec-fetch-site': site }),
        operation
      );
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({
        error: 'Open Settings on this ServerMon instance.',
      });
      expect(mocks.connectDB).not.toHaveBeenCalled();
      expect(operation).not.toHaveBeenCalled();
    }
  );

  it('checks for an active admin on primary and rejects when missing', async () => {
    mocks.read.mockResolvedValue(null);
    const operation = vi.fn();
    const response = await authorizedAdminBrowser(
      makeRequest({ 'sec-fetch-site': 'same-origin' }),
      operation
    );
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: 'An active administrator is required.',
    });
    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.exists).toHaveBeenCalledWith({ _id: ADMIN_ID, isActive: true, role: 'admin' });
    expect(mocks.read).toHaveBeenCalledWith('primary');
    expect(operation).not.toHaveBeenCalled();
  });

  it('runs the operation for an active admin session', async () => {
    const expected = noStoreJson({ created: true }, 201);
    const operation = vi.fn().mockResolvedValue(expected);
    const response = await authorizedAdminBrowser(
      makeRequest({ 'sec-fetch-site': 'same-origin' }),
      operation
    );
    expect(response).toBe(expected);
    expect(operation).toHaveBeenCalledOnce();
  });

  it('maps CliError to its status and message', async () => {
    const operation = vi.fn().mockRejectedValue(new CliError('CONFLICT', 'Already exists.'));
    const response = await authorizedAdminBrowser(makeRequest(), operation);
    expect(response.status).toBe(409);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({ error: 'Already exists.' });
  });

  it('maps ZodError to 400 with the first issue message', async () => {
    const zodError = new z.ZodError([
      { code: 'custom', path: ['name'], message: 'Token name is required.' },
    ]);
    const operation = vi.fn().mockRejectedValue(zodError);
    const response = await authorizedAdminBrowser(makeRequest(), operation);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'Token name is required.' });
  });

  it('maps Mongo duplicate key errors to 409', async () => {
    const operation = vi.fn().mockRejectedValue({ code: 11000 });
    const response = await authorizedAdminBrowser(makeRequest(), operation);
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: 'This token name is already in use.',
    });
  });

  it('maps unexpected errors to 500 with the provided message and logs the method', async () => {
    const operation = vi.fn().mockRejectedValue(new Error('sensitive db detail'));
    const response = await authorizedAdminBrowser(
      makeRequest({}, 'DELETE'),
      operation,
      'Custom failure message.'
    );
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'Custom failure message.' });
    expect(mocks.logError).toHaveBeenCalledWith('CLI admin management request failed', {
      method: 'DELETE',
    });
  });
});
