// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChromiumMissing, installChromium } from '@/lib/browser/chromium';
vi.mock(import('@/lib/browser/chromium'), async (original) => ({
  ...(await original()),
  installChromium: vi.fn(),
}));
import { GET, POST } from './route';

const id = '13a5dfb8-c645-4524-9d35-9d5c232907dd';
const { page, manager } = vi.hoisted(() => {
  const page = {
    isClosed: vi.fn(),
    setViewportSize: vi.fn(),
    goto: vi.fn(),
    goBack: vi.fn(),
    goForward: vi.fn(),
    reload: vi.fn(),
    screenshot: vi.fn(),
    url: vi.fn(),
    viewportSize: vi.fn(),
    mouse: { move: vi.fn(), up: vi.fn(), down: vi.fn(), wheel: vi.fn() },
    keyboard: { press: vi.fn(), insertText: vi.fn() },
  };
  return {
    page,
    manager: {
      start: vi.fn(),
      get: vi.fn<() => { page: typeof page } | undefined>(() => ({ page })),
      stop: vi.fn(),
    },
  };
});
vi.mock('@/lib/browser/runtime', () => ({ browserManager: manager }));
vi.mock('@/app/api/modules/script-runner/_shared', () => ({
  authorized: (_req: Request, fn: (actor: { username: string }) => Promise<Response>) =>
    fn({ username: 'admin' }),
  body: async (req: Request, schema: { parse: (data: unknown) => unknown }) =>
    schema.parse(await req.json()),
  data: (value: unknown, status = 200) => Response.json(value, { status }),
  RequestError: class extends Error {
    constructor(
      message: string,
      public readonly status = 400
    ) {
      super(message);
    }
  },
}));
const endpoint = 'http://localhost/api/modules/browser';
function post(action: Record<string, unknown>) {
  return POST(new Request(endpoint, { method: 'POST', body: JSON.stringify({ id, ...action }) }));
}
describe('Browser input', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    manager.start.mockResolvedValue(id);
    page.isClosed.mockReturnValue(false);
  });
  it('prepares a compact viewport before returning the session', async () => {
    const response = await post({ action: 'start', compact: true });
    expect(response.status).toBe(201);
    expect(manager.get).toHaveBeenCalledWith(id, 'admin');
    expect(page.setViewportSize).toHaveBeenCalledWith({ width: 390, height: 680 });
  });
  it('passes click counts to Chromium and rejects out-of-bounds clicks', async () => {
    await post({ action: 'click', x: 1279, y: 799, clickCount: 2 });
    expect(page.mouse.move).toHaveBeenCalledWith(1279, 799);
    expect(page.mouse.down).toHaveBeenCalledWith({ clickCount: 2 });
    expect(page.mouse.up).toHaveBeenCalledWith({ clickCount: 2 });
    await expect(post({ action: 'click', x: 1280, y: 800 })).rejects.toThrow();
    expect(page.mouse.down).toHaveBeenCalledTimes(1);
  });
  it('releases the mouse even when dragging fails', async () => {
    page.mouse.move
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('interrupted'));
    await expect(post({ action: 'drag', from: { x: 1, y: 2 }, x: 100, y: 200 })).rejects.toThrow(
      'interrupted'
    );
    expect(page.mouse.down).toHaveBeenCalledOnce();
    expect(page.mouse.up).toHaveBeenCalledOnce();
  });
  it('frees a closed session when the client requests a frame', async () => {
    page.isClosed.mockReturnValue(true);
    await expect(GET(new Request(endpoint + '?id=' + id))).rejects.toMatchObject({ status: 404 });
    expect(manager.stop).toHaveBeenCalledWith(id, 'admin');
  });

  it('signals a missing executable without installing automatically', async () => {
    manager.start.mockRejectedValueOnce(new ChromiumMissing());
    const res = await post({ action: 'start' });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'CHROMIUM_MISSING' });
    expect(installChromium).not.toHaveBeenCalled();
  });
  it('accepts only the fixed installer action and hides internal download errors', async () => {
    const install = () =>
      POST(new Request(endpoint, { method: 'POST', body: JSON.stringify({ action: 'install' }) }));
    await expect(post({ action: 'install', path: '/tmp/test' })).rejects.toThrow();
    expect(installChromium).not.toHaveBeenCalled();
    vi.mocked(installChromium).mockRejectedValueOnce(new Error('private logs'));
    await expect(install()).rejects.toThrow(/^Installation failed/);
    expect(await (await install()).json()).toEqual({ ok: true });
  });

  it('stops a newly started session when compact viewport setup fails', async () => {
    page.setViewportSize.mockRejectedValueOnce(new Error('viewport boom'));
    await expect(post({ action: 'start', compact: true })).rejects.toMatchObject({
      message: 'Could not prepare the mobile viewport.',
      status: 503,
    });
    expect(manager.stop).toHaveBeenCalledWith(id, 'admin');
  });

  it('returns 503 with a fallback message when starting Chromium throws non-Error values', async () => {
    manager.start.mockRejectedValueOnce(new Error('sandbox unavailable'));
    await expect(post({ action: 'start' })).rejects.toMatchObject({
      message: 'sandbox unavailable',
      status: 503,
    });
    manager.start.mockRejectedValueOnce('raw failure');
    await expect(post({ action: 'start' })).rejects.toMatchObject({
      message: 'Could not start Chromium.',
      status: 503,
    });
  });

  it('stops the requested session for the current user', async () => {
    const res = await post({ action: 'stop' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(manager.stop).toHaveBeenCalledWith(id, 'admin');
  });

  it('defaults scheme-less URLs to https and preserves explicit http URLs', async () => {
    page.goto.mockResolvedValue(undefined);
    await post({ action: 'navigate', url: 'example.com/status' });
    expect(page.goto).toHaveBeenLastCalledWith('https://example.com/status', {
      waitUntil: 'domcontentloaded',
      timeout: 15000,
    });
    await post({ action: 'navigate', url: 'http://internal.local:8080/health' });
    expect(page.goto).toHaveBeenLastCalledWith('http://internal.local:8080/health', {
      waitUntil: 'domcontentloaded',
      timeout: 15000,
    });
  });

  it('rejects malformed and non-http(s) navigation URLs before calling goto', async () => {
    for (const url of ['http://[::1', 'javascript:alert(1)']) {
      await expect(post({ action: 'navigate', url })).rejects.toMatchObject({
        message: 'Enter a valid web address.',
        status: 400,
      });
    }
    for (const url of ['javascript://%0aalert(1)', 'file:///etc/passwd', 'ftp://example.com']) {
      await expect(post({ action: 'navigate', url })).rejects.toMatchObject({
        message: 'Only HTTP and HTTPS addresses are supported.',
        status: 400,
      });
    }
    expect(page.goto).not.toHaveBeenCalled();
  });

  it('maps navigation failures to a 502 error', async () => {
    page.goto.mockRejectedValueOnce(new Error('net::ERR_NAME_NOT_RESOLVED'));
    await expect(
      post({ action: 'navigate', url: 'https://missing.example' })
    ).rejects.toMatchObject({ status: 502 });
  });

  it('dispatches back, forward, and reload with the shared navigation options', async () => {
    const opts = { waitUntil: 'domcontentloaded', timeout: 15000 };
    await post({ action: 'back' });
    await post({ action: 'forward' });
    await post({ action: 'reload' });
    expect(page.goBack).toHaveBeenCalledWith(opts);
    expect(page.goForward).toHaveBeenCalledWith(opts);
    expect(page.reload).toHaveBeenCalledWith(opts);
  });

  it('validates clickCount bounds and rejects non-integer counts', async () => {
    await expect(post({ action: 'click', x: 10, y: 20, clickCount: 0 })).rejects.toThrow();
    await expect(post({ action: 'click', x: 10, y: 20, clickCount: 4 })).rejects.toThrow();
    await expect(post({ action: 'click', x: 10, y: 20, clickCount: 1.5 })).rejects.toThrow();
    expect(page.mouse.down).not.toHaveBeenCalled();
  });

  it('dispatches move and scroll actions and rejects out-of-range scroll deltas', async () => {
    await post({ action: 'move', x: 42, y: 84 });
    expect(page.mouse.move).toHaveBeenCalledWith(42, 84);
    await post({ action: 'scroll', x: 100, y: 200, deltaX: -120, deltaY: 360 });
    expect(page.mouse.move).toHaveBeenCalledWith(100, 200);
    expect(page.mouse.wheel).toHaveBeenCalledWith(-120, 360);
    await expect(
      post({ action: 'scroll', x: 100, y: 200, deltaX: 0, deltaY: 1001 })
    ).rejects.toThrow();
    expect(page.mouse.wheel).toHaveBeenCalledTimes(1);
  });

  it('dispatches key and text input and enforces input length bounds', async () => {
    await post({ action: 'key', key: 'Enter' });
    expect(page.keyboard.press).toHaveBeenCalledWith('Enter');
    await post({ action: 'text', text: 'hello world' });
    expect(page.keyboard.insertText).toHaveBeenCalledWith('hello world');
    await expect(post({ action: 'key', key: '' })).rejects.toThrow();
    await expect(post({ action: 'text', text: 'a'.repeat(4097) })).rejects.toThrow();
  });

  it('returns base64 screenshot data, url, and viewport on GET', async () => {
    page.screenshot.mockResolvedValueOnce(Buffer.from('jpeg-bytes'));
    page.url.mockReturnValueOnce('https://example.com');
    page.viewportSize.mockReturnValueOnce({ width: 1280, height: 800 });
    const res = await GET(new Request(endpoint + '?id=' + id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      image: Buffer.from('jpeg-bytes').toString('base64'),
      url: 'https://example.com',
      viewport: { width: 1280, height: 800 },
    });
    expect(page.screenshot).toHaveBeenCalledWith({
      type: 'jpeg',
      quality: 65,
      timeout: 5000,
      scale: 'css',
    });
  });

  it('returns 404 when screenshot fails because the page closed mid-capture', async () => {
    page.isClosed.mockReturnValueOnce(false).mockReturnValueOnce(true);
    page.screenshot.mockRejectedValueOnce(new Error('Target closed'));
    await expect(GET(new Request(endpoint + '?id=' + id))).rejects.toMatchObject({
      message: 'Browser session has expired.',
      status: 404,
    });
  });

  it('returns 503 when screenshot fails on an open page', async () => {
    page.isClosed.mockReturnValue(false);
    page.screenshot.mockRejectedValueOnce(new Error('timeout'));
    await expect(GET(new Request(endpoint + '?id=' + id))).rejects.toMatchObject({
      message: 'Could not capture the browser view.',
      status: 503,
    });
  });

  it('returns 404 without calling stop when no session exists for the id', async () => {
    manager.get.mockReturnValueOnce(undefined);
    await expect(GET(new Request(endpoint))).rejects.toMatchObject({
      message: 'Browser session has expired.',
      status: 404,
    });
    expect(manager.get).toHaveBeenCalledWith('', 'admin');
    expect(manager.stop).not.toHaveBeenCalled();
  });
});
