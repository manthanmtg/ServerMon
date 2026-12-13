/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockConnectDB, mockFindById } = vi.hoisted(() => ({
  mockConnectDB: vi.fn().mockResolvedValue(undefined),
  mockFindById: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ default: mockConnectDB }));
vi.mock('@/models/BrandSettings', () => ({
  default: {
    findById: mockFindById,
  },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { GET } from './route';

function makeRequest() {
  return new Request('http://localhost/api/settings/branding/icon');
}

describe('GET /api/settings/branding/icon', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.SERVERMON_BRANDING_MOCK;
  });

  afterEach(() => {
    delete process.env.SERVERMON_BRANDING_MOCK;
  });

  it('returns the uploaded branding logo as the favicon', async () => {
    const logoBody = Buffer.from('logo');
    const logoBase64 = `data:image/png;base64,${logoBody.toString('base64')}`;
    mockFindById.mockReturnValue({ lean: () => Promise.resolve({ logoBase64 }) });

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    );
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('logo');
  });

  it('serves SVG logos with sandboxed CSP and nosniff headers', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    const logoBase64 = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
    mockFindById.mockReturnValue({ lean: () => Promise.resolve({ logoBase64 }) });

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/svg+xml');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    );
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe(svg);
  });

  it('rejects non-image data URI content types and falls back to default icon', async () => {
    const html = '<script>alert(1)</script>';
    const logoBase64 = `data:text/html;base64,${Buffer.from(html).toString('base64')}`;
    mockFindById.mockReturnValue({ lean: () => Promise.resolve({ logoBase64 }) });

    const response = await GET(makeRequest());

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/icon.png');
  });

  it('falls back to default icon when non-base64 data URI has malformed encoding', async () => {
    mockFindById.mockReturnValue({
      lean: () => Promise.resolve({ logoBase64: 'data:image/svg+xml,%E0%A4%A' }),
    });

    const response = await GET(makeRequest());

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/icon.png');
  });

  it('redirects to the default icon when no uploaded logo exists', async () => {
    mockFindById.mockReturnValue({ lean: () => Promise.resolve({ logoBase64: '' }) });

    const response = await GET(makeRequest());

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/icon.png');
  });

  it('redirects to the default icon when branding lookup fails', async () => {
    mockFindById.mockReturnValue({ lean: () => Promise.reject(new Error('db error')) });

    const response = await GET(makeRequest());

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/icon.png');
  });

  it('uses the default icon without DB access when branding mock is enabled', async () => {
    process.env.SERVERMON_BRANDING_MOCK = '1';

    const response = await GET(makeRequest());

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost/icon.png');
    expect(mockConnectDB).not.toHaveBeenCalled();
  });
});
