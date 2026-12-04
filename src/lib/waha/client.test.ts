/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WahaHttpError,
  normalizeWahaSession,
  wahaHealth,
  wahaListSessions,
  wahaQrImage,
  wahaSessionAction,
} from './client';

const opts = { baseUrl: 'http://127.0.0.1:3000/', apiKey: 'test-key' };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('normalizeWahaSession', () => {
  it('maps WAHA statuses to normalized union', () => {
    expect(normalizeWahaSession({ name: 'a', status: 'SCAN_QR_CODE' }).status).toBe('SCAN_QR');
    expect(normalizeWahaSession({ name: 'a', status: 'WORKING' }).status).toBe('WORKING');
    expect(normalizeWahaSession({ name: 'a', status: 'PASSKEY_REQUIRED' }).status).toBe(
      'NEEDS_PASSKEY'
    );
  });

  it('passes through unknown statuses and setError reason', () => {
    const normalized = normalizeWahaSession({
      name: 'a',
      status: 'FUTURE_STATUS',
      setError: 'banned',
    });
    expect(normalized.status).toBe('UNKNOWN');
    expect(normalized.rawStatus).toBe('FUTURE_STATUS');
    expect(normalized.reason).toBe('banned');
  });
});

describe('wahaHealth', () => {
  it('requests /health with the API key header and trims the base URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(wahaHealth(opts)).resolves.toEqual({ ok: true, status: 200 });
    expect(String(fetchMock.mock.calls[0][0])).toBe('http://127.0.0.1:3000/health');
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toEqual({
      'X-Api-Key': 'test-key',
    });
  });

  it('reports ok false with the HTTP status on 503', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    await expect(wahaHealth(opts)).resolves.toEqual({ ok: false, status: 503 });
  });
});

describe('wahaListSessions', () => {
  it('normalizes the sessions payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify([{ name: 'default', status: 'SCAN_QR_CODE' }]), {
          status: 200,
        })
      )
    );
    const sessions = await wahaListSessions(opts);
    expect(sessions).toEqual([{ name: 'default', status: 'SCAN_QR', rawStatus: 'SCAN_QR_CODE' }]);
  });

  it('throws WahaHttpError on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"message":"nope"}', { status: 401 }))
    );
    await expect(wahaListSessions(opts)).rejects.toBeInstanceOf(WahaHttpError);
  });

  it('throws on a non-array payload', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"x":1}', { status: 200 })));
    await expect(wahaListSessions(opts)).rejects.toThrow(/invalid response/i);
  });
});

describe('wahaSessionAction', () => {
  it('POSTs to the session action endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await wahaSessionAction(opts, 'default', 'start');
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'http://127.0.0.1:3000/api/sessions/default/start'
    );
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST');
  });
});

describe('wahaQrImage', () => {
  it('fetches the QR as PNG bytes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
    );
    const bytes = await wahaQrImage(opts, 'default');
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain(
      '/api/default/auth/qr?format=image'
    );
  });
});

describe('mock mode', () => {
  it('never touches the network when SERVERMON_WAHA_MOCK=1', async () => {
    vi.stubEnv('SERVERMON_WAHA_MOCK', '1');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(wahaHealth(opts)).resolves.toEqual({ ok: true, status: 200 });
    await expect(wahaListSessions(opts)).resolves.toHaveLength(3);
    await expect(wahaQrImage(opts, 'default')).resolves.toBeInstanceOf(Uint8Array);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
