/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// End-to-end through the three real layers (route → service → client) with
// only non-WAHA boundaries mocked. The WAHA client's fetch is stubbed at the
// global boundary — service and client run for real.
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/session', () => ({
  getSession: vi.fn().mockResolvedValue({ user: { role: 'admin' } }),
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const { instanceDoc } = vi.hoisted(() => ({
  instanceDoc: {
    baseUrl: 'http://waha.test:3000',
    apiKey: 'test-key-1234',
    keyLast4: '1234',
    name: 'Primary',
  },
}));
vi.mock('@/models/WahaInstance', () => ({
  default: {
    findById: vi.fn(() => {
      const chain = Promise.resolve(instanceDoc) as Promise<unknown> & {
        select: () => typeof chain;
      };
      chain.select = () => chain;
      return chain;
    }),
  },
  maskApiKey: (key: string) => (key.length <= 4 ? '••••' : `••••${key.slice(-4)}`),
}));

import { POST } from './route';

const params = Promise.resolve({ id: 'inst-1' });

function makeRequest(body: unknown): Request {
  return new Request('http://localhost/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  // Plain object stub: resilientFetch only needs ok/status/headers/arrayBuffer
  // for this path. A minimal 4-byte fake PNG proves the byte-buffer → base64
  // → DTO → route chain without mocking any real application layer.
  const stub = {
    ok: true,
    status: 200,
    headers: new Headers(),
    arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
  };
  fetchMock.mockReset().mockResolvedValue(stub);
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('QR flow e2e (route → service → client → stubbed fetch)', () => {
  it('returns a data:image/png URL whose bytes came from the WAHA QR endpoint', async () => {
    const res = await POST(makeRequest({ session: 'default', action: 'qr' }), { params });

    expect(res.status).toBe(200);
    const json = (await res.json()) as { qr: string };
    expect(json.qr).toMatch(/^data:image\/png;base64,/);
    const base64 = json.qr.slice('data:image/png;base64,'.length);
    expect(Array.from(Buffer.from(base64, 'base64'))).toEqual([137, 80, 78, 71]);
  });

  it('calls the WAHA QR endpoint on the right host with the stored API key', async () => {
    await POST(makeRequest({ session: 'default', action: 'qr' }), { params });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://waha.test:3000/api/default/auth/qr?format=image');
    expect((init.headers as Record<string, string>)['X-Api-Key']).toBe('test-key-1234');
  });
});
