/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockUpdate, mockDelete } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockUpdate: vi.fn(),
  mockDelete: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/waha/service')>();
  return {
    ...actual,
    updateWahaInstance: mockUpdate,
    deleteWahaInstance: mockDelete,
  };
});

import { DELETE, PATCH } from './route';

const params = Promise.resolve({ id: 'inst-1' });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

describe('PATCH /api/modules/waha/instances/[id]', () => {
  it('updates and returns the DTO', async () => {
    mockUpdate.mockResolvedValue({ id: 'inst-1', enabled: false });
    const res = await PATCH(
      new Request('http://localhost/x', {
        method: 'PATCH',
        body: JSON.stringify({ enabled: false }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.instance.enabled).toBe(false);
  });

  it('returns 400 when the payload fails schema validation', async () => {
    const res = await PATCH(
      new Request('http://localhost/x', {
        method: 'PATCH',
        body: JSON.stringify({ enabled: 'yes' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params }
    );
    expect(res.status).toBe(400);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('returns 404 when the instance is missing', async () => {
    mockUpdate.mockRejectedValue(new Error('WAHA instance not found'));
    const res = await PATCH(new Request('http://localhost/x', { method: 'PATCH', body: '{}' }), {
      params,
    });
    expect(res.status).toBe(404);
  });

  it('returns 401 without an admin session', async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await PATCH(new Request('http://localhost/x', { method: 'PATCH', body: '{}' }), {
      params,
    });
    expect(res.status).toBe(401);
  });

  it('returns 500 with a generic message on unexpected failure', async () => {
    mockUpdate.mockRejectedValue(new Error('CastError: malformed id "zzz" at path "_id"'));
    const res = await PATCH(new Request('http://localhost/x', { method: 'PATCH', body: '{}' }), {
      params,
    });
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Failed to update WAHA instance');
    expect(JSON.stringify(json)).not.toContain('CastError');
  });
});

describe('DELETE /api/modules/waha/instances/[id]', () => {
  it('deletes and reports the message', async () => {
    mockDelete.mockResolvedValue({ message: 'Removed WAHA instance Primary and container' });
    const res = await DELETE(new Request('http://localhost/x', { method: 'DELETE' }), { params });
    expect(res.status).toBe(200);
    expect((await res.json()).message).toContain('Removed');
  });

  it('returns 409 with the actionable message when container removal fails', async () => {
    mockDelete.mockRejectedValue(
      new Error('Container removal failed: Cannot connect to the Docker daemon')
    );
    const res = await DELETE(new Request('http://localhost/x', { method: 'DELETE' }), { params });
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error).toContain('Container removal failed');
  });

  it('returns 500 with a generic message on unexpected failure', async () => {
    mockDelete.mockRejectedValue(new Error('CastError: malformed id "zzz" at path "_id"'));
    const res = await DELETE(new Request('http://localhost/x', { method: 'DELETE' }), { params });
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Failed to delete WAHA instance');
    expect(JSON.stringify(json)).not.toContain('CastError');
  });
});
