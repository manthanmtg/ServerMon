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
  it.each([
    ['STOPPED', 'STOPPED'],
    ['STARTING', 'STARTING'],
    ['SCAN_QR_CODE', 'SCAN_QR'],
    ['PASSKEY_REQUIRED', 'NEEDS_PASSKEY'],
    ['PASSKEY_CONFIRMATION_REQUIRED', 'NEEDS_PASSKEY'],
    ['WORKING', 'WORKING'],
    ['FAILED', 'FAILED'],
    // Unknown statuses pass through as UNKNOWN with the raw status kept.
    ['FUTURE_STATUS', 'UNKNOWN'],
  ] as const)('maps WAHA status %s to %s', (rawStatus, expected) => {
    const normalized = normalizeWahaSession({ name: 'a', status: rawStatus });
    expect(normalized).toEqual({
      name: 'a',
      status: expected,
      rawStatus,
      reason: undefined,
    });
  });

  it('passes through the setError reason', () => {
    const normalized = normalizeWahaSession({
      name: 'a',
      status: 'FAILED',
      setError: 'banned',
    });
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

  it.each([[null], [{}], [{ name: 'default', status: 42 }]])(
    'rejects malformed session entries',
    async (entry) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(JSON.stringify([entry]), { status: 200 }))
      );
      await expect(wahaListSessions(opts)).rejects.toThrow(WahaHttpError);
    }
  );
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

  // Several WAHA versions answer accepted actions with 204 or an empty 200
  // body; that must resolve, not surface as a failure to the admin.
  it('resolves an accepted action with an empty 204 body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(wahaSessionAction(opts, 'default', 'stop')).resolves.toBeUndefined();
  });

  it('resolves an accepted action with an empty 200 body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
    await expect(wahaSessionAction(opts, 'default', 'logout')).resolves.toBeUndefined();
  });

  it('keeps strict parsing for list-sessions with an empty body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
    await expect(wahaListSessions(opts)).rejects.toThrow(/invalid response/i);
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

describe('redirect handling', () => {
  // fetch only strips Authorization on cross-origin redirects, so a followed
  // redirect would re-send our X-Api-Key to any redirect target. Every WAHA
  // request must therefore use redirect: 'manual'.
  it('always requests redirect: manual so the API key is never forwarded to redirect targets', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response('[]', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await wahaHealth(opts);
    await wahaListSessions(opts);
    await wahaSessionAction(opts, 'default', 'start');
    await wahaQrImage(opts, 'default');
    expect(fetchMock).toHaveBeenCalledTimes(4);
    for (const call of fetchMock.mock.calls) {
      expect((call[1] as RequestInit).redirect).toBe('manual');
    }
  });
});

describe('wahaQrImage size cap', () => {
  it('rejects an oversized QR response before buffering', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-length': '6000000' },
        })
      )
    );
    await expect(wahaQrImage(opts, 'default')).rejects.toThrow(/WAHA QR response too large/);
  });

  it.each([undefined, '3'])('rejects an oversized body with content-length %s', async (length) => {
    const headers = length ? { 'content-length': length } : undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(new Uint8Array(2_000_001), { headers }))
    );
    await expect(wahaQrImage(opts, 'default')).rejects.toThrow(/WAHA QR response too large/);
  });

  it('buffers normally-sized QR responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-length': '3' },
        })
      )
    );
    await expect(wahaQrImage(opts, 'default')).resolves.toEqual(new Uint8Array([1, 2, 3]));
  });
});
