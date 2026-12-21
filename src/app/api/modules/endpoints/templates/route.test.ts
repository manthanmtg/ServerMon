/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockLogError } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('@/lib/session', () => ({
  getSession: mockGetSession,
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: mockLogError,
  }),
}));

import { GET } from './route';

describe('GET /api/modules/endpoints/templates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ user: { id: 'admin-1', role: 'admin' } });
  });

  it('rejects unauthenticated requests with 401', async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await GET();
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: 'Unauthorized' });
  });

  it('returns 500 when session lookup fails', async () => {
    mockGetSession.mockRejectedValue(new Error('session failure'));

    const res = await GET();
    expect(res.status).toBe(500);
    expect(mockLogError).toHaveBeenCalledTimes(1);
    await expect(res.json()).resolves.toEqual({ error: 'Failed to fetch endpoint templates' });
  });

  it('returns templates array', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json.templates)).toBe(true);
    expect(json.templates.length).toBeGreaterThan(0);
  });

  it('each template has required fields', async () => {
    const res = await GET();
    const json = await res.json();
    for (const t of json.templates) {
      expect(typeof t.id).toBe('string');
      expect(typeof t.name).toBe('string');
      expect(typeof t.description).toBe('string');
      expect(typeof t.method).toBe('string');
      expect(typeof t.endpointType).toBe('string');
    }
  });

  it('includes health-check template', async () => {
    const res = await GET();
    const json = await res.json();
    const healthCheck = json.templates.find((t: { id: string }) => t.id === 'health-check');
    expect(healthCheck).toBeDefined();
    expect(healthCheck.method).toBe('GET');
    expect(healthCheck.endpointType).toBe('script');
  });

  it('includes webhook templates', async () => {
    const res = await GET();
    const json = await res.json();
    const webhookTemplates = json.templates.filter(
      (t: { endpointType: string }) => t.endpointType === 'webhook'
    );
    expect(webhookTemplates.length).toBeGreaterThan(0);
  });

  it('template tags are arrays', async () => {
    const res = await GET();
    const json = await res.json();
    for (const t of json.templates) {
      expect(Array.isArray(t.tags)).toBe(true);
    }
  });
});
