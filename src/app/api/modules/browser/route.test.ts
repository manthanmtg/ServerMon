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
    mouse: { move: vi.fn(), up: vi.fn(), down: vi.fn() },
  };
  return { page, manager: { start: vi.fn(), get: vi.fn(() => ({ page })), stop: vi.fn() } };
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
      public status: number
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
});
