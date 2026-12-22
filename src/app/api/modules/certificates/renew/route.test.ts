/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockGetSession, mockRenewCertificate } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRenewCertificate: vi.fn(),
}));

vi.mock('@/lib/certificates/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/certificates/service')>();
  return {
    ...actual,
    certificatesService: { renewCertificate: mockRenewCertificate },
  };
});
vi.mock('@/lib/session', () => ({
  getSession: mockGetSession,
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { POST } from './route';
import { NextRequest } from 'next/server';

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/modules/certificates/renew', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/modules/certificates/renew', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
  });

  it('returns 401 when the request is unauthenticated', async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await POST(makeRequest({ domain: 'example.com' }));

    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe('Unauthorized');
    expect(mockRenewCertificate).not.toHaveBeenCalled();
  });

  it('renews certificate successfully', async () => {
    mockRenewCertificate.mockResolvedValue({ success: true, message: 'Renewed' });
    const res = await POST(makeRequest({ domain: 'example.com' }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(mockRenewCertificate).toHaveBeenCalledWith('example.com');
  });

  it('returns 400 when domain is missing', async () => {
    const res = await POST(makeRequest({}));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('domain is required');
  });

  it('returns 400 when domain is not a string', async () => {
    const res = await POST(makeRequest({ domain: 123 }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('domain is required');
  });

  it('returns 400 when domain is null', async () => {
    const res = await POST(makeRequest({ domain: null }));
    expect(res.status).toBe(400);
  });

  it('returns 400 for malformed JSON body', async () => {
    const req = new NextRequest('http://localhost/api/modules/certificates/renew', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Invalid JSON body');
    expect(mockRenewCertificate).not.toHaveBeenCalled();
  });

  it('rejects option injection and path traversal certificate names', async () => {
    for (const domain of [
      '--dry-run',
      '--deploy-hook=id',
      '-d',
      '../example.com',
      'example..com',
      'example.com/sub',
      'example.com; id',
      ' example.com',
      'example.com ',
      'example.com-',
    ]) {
      const res = await POST(makeRequest({ domain }));
      expect(res.status, `expected 400 for ${JSON.stringify(domain)}`).toBe(400);
      const json = await res.json();
      expect(json.error).toBe('Invalid certificate name');
    }
    expect(mockRenewCertificate).not.toHaveBeenCalled();
  });

  it('accepts valid disambiguated certbot certificate names', async () => {
    mockRenewCertificate.mockResolvedValue({ success: true, output: 'Renewed' });
    const res = await POST(makeRequest({ domain: 'sub.example.com-0001' }));
    expect(res.status).toBe(200);
    expect(mockRenewCertificate).toHaveBeenCalledWith('sub.example.com-0001');
  });

  it('returns 500 on service error', async () => {
    mockRenewCertificate.mockRejectedValue(new Error('certbot failed'));
    const res = await POST(makeRequest({ domain: 'example.com' }));
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe('Failed to renew certificate');
  });
});
