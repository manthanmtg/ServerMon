// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCloudflareSpeedtest } from './cloudflare-speedtest';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('built-in network speed test', () => {
  it('warms up, takes median latency and stops increasing payloads on slow links', async () => {
    let now = 0;
    const elapsed = [200, 25, 16, 100, 100, 1000, 2000];
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const fetchMock = vi.fn(async (url: string) => {
      now += elapsed.shift()!;
      const bytes = Number(new URL(url).searchParams.get('bytes'));
      return new Response(new Uint8Array(bytes));
    });
    vi.stubGlobal('fetch', fetchMock);
    expect(await runCloudflareSpeedtest()).toEqual({
      serverName: 'Cloudflare',
      pingMs: 25,
      downloadMbps: 8,
      uploadMbps: 0.4,
      bytesReceived: 1100000,
      bytesSent: 100000,
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://speed.cloudflare.com/__up',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        signal: expect.any(AbortSignal),
      })
    );
  });
  it('rejects HTTP errors and incomplete downloads', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(new Response('unexpected'))
    );
    await expect(runCloudflareSpeedtest()).rejects.toThrow('HTTP 503');
    await expect(runCloudflareSpeedtest()).rejects.toThrow('incomplete');
  });
});
