import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserError, request } from './browser-api';

afterEach(() => vi.unstubAllGlobals());

describe('browser API error responses', () => {
  it('uses a safe fallback for malformed error and code fields', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify({ error: {}, code: 123 }), { status: 500 }))
    );

    const error = await request({ action: 'install' }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(BrowserError);
    expect(error).toMatchObject({
      message: 'Browser request failed.',
      status: 500,
      code: undefined,
    });
  });
});
