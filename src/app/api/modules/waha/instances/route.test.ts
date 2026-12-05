/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockList, mockCreate } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockList: vi.fn(),
  mockCreate: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/waha/service')>();
  return {
    ...actual,
    listWahaInstances: mockList,
    createWahaInstance: mockCreate,
  };
});

import { GET, POST } from './route';

function makeRequest(body?: unknown): Request {
  return new Request('http://localhost/api/modules/waha/instances', {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

describe('GET /api/modules/waha/instances', () => {
  it('returns 401 without an admin session', async () => {
    mockGetSession.mockResolvedValue({ user: { role: 'user' } });
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('returns instances', async () => {
    mockList.mockResolvedValue([{ id: '1', apiKeyMasked: '••••1234' }]);
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.instances).toHaveLength(1);
    // No raw apiKey field in the response (apiKeyMasked legitimately contains
    // the substring, so assert on the exact quoted key).
    expect(JSON.stringify(json)).not.toContain('"apiKey"');
  });

  it('returns 500 with a generic message on service failure', async () => {
    mockList.mockRejectedValue(new Error('CastError: malformed id "zzz" at path "_id"'));
    const res = await GET();
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Failed to list WAHA instances');
    expect(JSON.stringify(json)).not.toContain('CastError');
  });
});

describe('POST /api/modules/waha/instances', () => {
  it('creates a connect-mode instance', async () => {
    mockCreate.mockResolvedValue({ id: '1', apiKeyMasked: '••••1234' });
    const res = await POST(
      makeRequest({ mode: 'connect', name: 'A', baseUrl: 'http://127.0.0.1:3000', apiKey: 'k' })
    );
    expect(res.status).toBe(201);
    expect(mockCreate).toHaveBeenCalledOnce();
  });

  it('returns 400 on validation failure', async () => {
    const res = await POST(makeRequest({ mode: 'deploy', name: 'A', port: 99999 }));
    expect(res.status).toBe(400);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('returns 401 without an admin session', async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(
      makeRequest({ mode: 'connect', name: 'A', baseUrl: 'http://x', apiKey: 'k' })
    );
    expect(res.status).toBe(401);
  });

  it('returns 409 on duplicate-key conflicts without leaking internals', async () => {
    mockCreate.mockRejectedValue(
      new Error('E11000 duplicate key error collection: wahainstances index: slug_1 dup key')
    );
    const res = await POST(
      makeRequest({ mode: 'connect', name: 'A', baseUrl: 'http://x', apiKey: 'k' })
    );
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error).toBe('A WAHA instance with that name already exists');
    expect(JSON.stringify(json)).not.toContain('E11000');
  });

  it('returns 500 with a generic message on unexpected service failure', async () => {
    mockCreate.mockRejectedValue(new Error('CastError: malformed id "zzz" at path "_id"'));
    const res = await POST(
      makeRequest({ mode: 'connect', name: 'A', baseUrl: 'http://x', apiKey: 'k' })
    );
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Failed to create WAHA instance');
    expect(JSON.stringify(json)).not.toContain('CastError');
  });
});
