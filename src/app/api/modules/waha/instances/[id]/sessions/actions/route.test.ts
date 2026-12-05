/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockRunAction } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRunAction: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/service', () => ({ runWahaSessionAction: mockRunAction }));

import { WahaHttpError } from '@/lib/waha/client';

import { POST } from './route';

const params = Promise.resolve({ id: 'inst-1' });

function makeRequest(body: unknown): Request {
  return new Request('http://localhost/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

describe('POST .../sessions/actions', () => {
  it('runs a start action', async () => {
    mockRunAction.mockResolvedValue({});
    const res = await POST(makeRequest({ session: 'default', action: 'start' }), { params });
    expect(res.status).toBe(200);
    expect(mockRunAction).toHaveBeenCalledWith('inst-1', 'default', 'start');
  });

  it('returns a QR data URL for the qr action', async () => {
    mockRunAction.mockResolvedValue({ qr: 'data:image/png;base64,AAA' });
    const res = await POST(makeRequest({ session: 'default', action: 'qr' }), { params });
    const json = await res.json();
    expect(json.qr).toMatch(/^data:image\/png;base64,/);
  });

  it('returns 400 for an invalid action', async () => {
    const res = await POST(makeRequest({ session: 'default', action: 'destroy' }), { params });
    expect(res.status).toBe(400);
  });

  it('returns 502 when WAHA rejects the action', async () => {
    mockRunAction.mockRejectedValue(new Error('WAHA /api/sessions/default/start failed: HTTP 500'));
    const res = await POST(makeRequest({ session: 'default', action: 'start' }), { params });
    expect(res.status).toBe(502);
  });

  it('maps a WahaHttpError status code to the response', async () => {
    mockRunAction.mockRejectedValue(
      new WahaHttpError(404, 'WAHA /api/sessions/default/start failed: HTTP 404')
    );
    const res = await POST(makeRequest({ session: 'default', action: 'start' }), { params });
    expect(res.status).toBe(404);
  });

  it('returns a generic message (not raw internals) on unexpected failure', async () => {
    mockRunAction.mockRejectedValue(new Error('CastError: malformed id "zzz" at path "_id"'));
    const res = await POST(makeRequest({ session: 'default', action: 'start' }), { params });
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.error).toBe('Failed to run WAHA session action');
    expect(JSON.stringify(json)).not.toContain('CastError');
  });
});
