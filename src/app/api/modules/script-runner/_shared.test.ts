/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { PythonEnvironmentError } from '@/lib/python-environments/requirements';
import { EnvironmentKeyError } from '@/lib/script-runner/environment';
import { RunQueueError } from '@/lib/script-runner/queue';
import { LinkedVariableError } from '@/lib/script-runner/variables';
import { authorized, body, data, failure, RequestError } from './_shared';

const { currentUser, session, mockLogger } = vi.hoisted(() => ({
  currentUser: vi.fn(),
  session: vi.fn(),
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('@/lib/db', () => ({ default: async () => undefined }));
vi.mock('@/lib/session', () => ({ getSession: session }));
vi.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));
vi.mock('@/models/User', () => ({
  default: { findOne: () => ({ select: () => ({ lean: currentUser }) }) },
}));

describe('Script Runner response helpers', () => {
  it('sets no-store cache headers on failure and data responses', async () => {
    const errRes = failure('Bad request.', 422);
    expect(errRes.status).toBe(422);
    expect(errRes.headers.get('cache-control')).toBe('no-store');
    await expect(errRes.json()).resolves.toEqual({ error: 'Bad request.' });

    const defaultOk = data({ ok: true });
    expect(defaultOk.status).toBe(200);
    expect(defaultOk.headers.get('cache-control')).toBe('no-store');
    await expect(defaultOk.json()).resolves.toEqual({ ok: true });

    const created = data({ id: '1' }, 201);
    expect(created.status).toBe(201);
    expect(created.headers.get('cache-control')).toBe('no-store');
    await expect(created.json()).resolves.toEqual({ id: '1' });
  });
});

describe('Script Runner access', () => {
  const request = new Request('http://localhost/api/modules/script-runner');
  const action = vi.fn(async () => data({ allowed: true }));

  beforeEach(() => {
    vi.resetAllMocks();
    session.mockResolvedValue({ user: { id: '504be61aa1e8e177abcd1234', role: 'admin' } });
    currentUser.mockResolvedValue({ username: 'current-name' });
    action.mockImplementation(async () => data({ allowed: true }));
  });

  it('denies a valid session when the administrator has been removed or demoted', async () => {
    currentUser.mockResolvedValue(null);
    expect((await authorized(request, action)).status).toBe(403);
    expect(action).not.toHaveBeenCalled();
  });

  it('uses the administrator name from the current account', async () => {
    currentUser.mockResolvedValue({ username: 'current-name' });
    expect((await authorized(request, action)).status).toBe(200);
    expect(action).toHaveBeenCalledWith({ username: 'current-name' });
  });

  it('rejects mutation requests from sibling origins', async () => {
    const crossOrigin = new Request('http://localhost/api/modules/script-runner/runs', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-site' },
    });
    expect((await authorized(crossOrigin, action)).status).toBe(403);
    expect(action).not.toHaveBeenCalled();
  });

  it('returns 401 when no session is present', async () => {
    session.mockResolvedValue(null);
    const res = await authorized(request, action);
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
    await expect(res.json()).resolves.toEqual({ error: 'Sign in to use Script Runner.' });
    expect(currentUser).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'missing user', value: {} },
    { label: 'non-object user', value: { user: 'admin' } },
    { label: 'non-admin role', value: { user: { id: '504be61aa1e8e177abcd1234', role: 'user' } } },
  ])('returns 403 for $label sessions', async ({ value }) => {
    session.mockResolvedValue(value);
    const res = await authorized(request, action);
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({
      error: 'Script Runner requires administrator access.',
    });
    expect(currentUser).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  });

  it('rejects cross-site mutations while allowing cross-site GET reads', async () => {
    const crossSitePost = new Request('http://localhost/api/modules/script-runner/runs', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    const postRes = await authorized(crossSitePost, action);
    expect(postRes.status).toBe(403);
    await expect(postRes.json()).resolves.toEqual({
      error: 'Send this request from ServerMon.',
    });
    expect(action).not.toHaveBeenCalled();

    const crossSiteGet = new Request('http://localhost/api/modules/script-runner/runs', {
      method: 'GET',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    const getRes = await authorized(crossSiteGet, action);
    expect(getRes.status).toBe(200);
    expect(action).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: 'missing id', user: { role: 'admin' } },
    { label: 'invalid ObjectId', user: { id: 'not-an-object-id', role: 'admin' } },
  ])('returns 403 when the session user has $label', async ({ user }) => {
    session.mockResolvedValue({ user });
    const res = await authorized(request, action);
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({
      error: 'Script Runner requires administrator access.',
    });
    expect(currentUser).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  });

  it.each([
    { error: new PythonEnvironmentError('Invalid package.', 422), status: 422 },
    { error: new RequestError('Bad payload.', 415), status: 415 },
    { error: new RequestError('Default bad request.'), status: 400 },
    { error: new LinkedVariableError('Variable missing.', 422), status: 422 },
    { error: new RunQueueError('Worker offline.', 503), status: 503 },
  ])('maps $error.constructor.name errors to status $status', async ({ error, status }) => {
    action.mockRejectedValue(error);
    const res = await authorized(request, action);
    expect(res.status).toBe(status);
    await expect(res.json()).resolves.toEqual({ error: error.message });
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it('maps EnvironmentKeyError to HTTP 503', async () => {
    const error = new EnvironmentKeyError();
    action.mockRejectedValue(error);
    const res = await authorized(request, action);
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ error: error.message });
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it('maps ZodError to HTTP 400 with the first issue or fallback message', async () => {
    action.mockRejectedValue(
      new z.ZodError([
        {
          code: 'custom',
          path: ['name'],
          message: 'Name is required.',
        },
      ])
    );
    const withIssue = await authorized(request, action);
    expect(withIssue.status).toBe(400);
    await expect(withIssue.json()).resolves.toEqual({ error: 'Name is required.' });

    action.mockRejectedValue(new z.ZodError([]));
    const emptyIssues = await authorized(request, action);
    expect(emptyIssues.status).toBe(400);
    await expect(emptyIssues.json()).resolves.toEqual({ error: 'Invalid request.' });
  });

  it('returns a generic 500 and logs only the error name for unexpected failures', async () => {
    action.mockRejectedValue(new TypeError('sensitive stack detail'));
    const res = await authorized(request, action);
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'Script Runner could not complete the request.',
    });
    expect(mockLogger.error).toHaveBeenCalledWith('Script Runner request failed', {
      method: 'GET',
      path: '/api/modules/script-runner',
      error: 'TypeError',
    });

    mockLogger.error.mockClear();
    action.mockRejectedValue('raw string failure');
    const nonErrorRes = await authorized(request, action);
    expect(nonErrorRes.status).toBe(500);
    expect(mockLogger.error).toHaveBeenCalledWith('Script Runner request failed', {
      method: 'GET',
      path: '/api/modules/script-runner',
      error: 'UnknownError',
    });
  });
});

describe('Script Runner JSON body parsing', () => {
  const schema = z.object({ name: z.string().min(1) });

  it('rejects requests without an application/json content type', async () => {
    const missingType = new Request('http://localhost/api/modules/script-runner', {
      method: 'POST',
      body: JSON.stringify({ name: 'job' }),
    });
    const plainText = new Request('http://localhost/api/modules/script-runner', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ name: 'job' }),
    });

    for (const req of [missingType, plainText]) {
      await expect(body(req, schema)).rejects.toMatchObject({
        name: 'Error',
        message: 'Send an application/json request.',
        status: 415,
      });
    }
  });

  it('throws RequestError 400 on malformed JSON', async () => {
    const req = new Request('http://localhost/api/modules/script-runner', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid',
    });

    await expect(body(req, schema)).rejects.toMatchObject({
      message: 'Invalid JSON body.',
      status: 400,
    });
  });

  it('parses valid JSON with charset and rejects schema mismatches', async () => {
    const validReq = new Request('http://localhost/api/modules/script-runner', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ name: 'nightly' }),
    });
    await expect(body(validReq, schema)).resolves.toEqual({ name: 'nightly' });

    const invalidReq = new Request('http://localhost/api/modules/script-runner', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '' }),
    });
    await expect(body(invalidReq, schema)).rejects.toBeInstanceOf(z.ZodError);
  });
});
