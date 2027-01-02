/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  executablePath: vi.fn<() => Promise<string>>(),
  prepareRootBrowser:
    vi.fn<
      (
        executable: string
      ) => Promise<{ profile: string; wrapper: string; cleanup: () => Promise<void> }>
    >(),
  launch: vi.fn(),
  launchPersistentContext: vi.fn(),
}));

vi.mock('./chromium', () => ({
  executablePath: mocks.executablePath,
}));

vi.mock('./root-launch', () => ({
  prepareRootBrowser: mocks.prepareRootBrowser,
}));

vi.mock('playwright-core', () => ({
  chromium: {
    launch: mocks.launch,
    launchPersistentContext: mocks.launchPersistentContext,
  },
}));

type EventHandler = (...args: unknown[]) => void;

function createMockPage() {
  const pageHandlers = new Map<string, EventHandler>();
  const contextHandlers = new Map<string, EventHandler>();
  const initScripts: Array<() => void> = [];

  const context = {
    on: vi.fn((event: string, handler: EventHandler) => {
      contextHandlers.set(event, handler);
    }),
  };

  const page = {
    on: vi.fn((event: string, handler: EventHandler) => {
      pageHandlers.set(event, handler);
    }),
    context: vi.fn(() => context),
    addInitScript: vi.fn(async (script: () => void) => {
      initScripts.push(script);
    }),
    close: vi.fn(async () => undefined),
  };

  return { page, context, pageHandlers, contextHandlers, initScripts };
}

class FakeAnchor {
  protocol: string;
  target: string;
  private attrs = new Map<string, string>();

  constructor(protocol: string, targetAttr?: string) {
    this.protocol = protocol;
    this.target = targetAttr ?? '';
    if (targetAttr !== undefined) {
      this.attrs.set('target', targetAttr);
    }
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    if (name === 'target') this.target = value;
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
    if (name === 'target') this.target = '';
  }
}

const originalPlatform = process.platform;
const originalGetuid = process.getuid;

function setRuntimeIdentity(platform: NodeJS.Platform, uid: number) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  Object.defineProperty(process, 'getuid', { value: () => uid, configurable: true });
}

function clearGlobalBrowserManager() {
  delete (globalThis as typeof globalThis & { servermonBrowserManager?: unknown })
    .servermonBrowserManager;
}

describe('browser runtime', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    clearGlobalBrowserManager();
    mocks.executablePath.mockResolvedValue('/usr/bin/chromium');
    setRuntimeIdentity('linux', 1000);
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
    Object.defineProperty(process, 'getuid', { value: originalGetuid, configurable: true });
    clearGlobalBrowserManager();
    vi.unstubAllGlobals();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reuses a global manager instance and registers an unref expiry timer', async () => {
    vi.useFakeTimers();
    const unrefSpy = vi.fn();
    const realSetInterval = globalThis.setInterval;
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval').mockImplementation(((
      callback: () => void,
      ms?: number
    ) => {
      const handle = realSetInterval(callback, ms);
      vi.spyOn(handle, 'unref').mockImplementation(() => {
        unrefSpy();
        return handle;
      });
      return handle;
    }) as typeof globalThis.setInterval);

    const first = await import('./runtime');
    vi.resetModules();
    const second = await import('./runtime');

    expect(second.browserManager).toBe(first.browserManager);
    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 60_000);
    expect(unrefSpy).toHaveBeenCalledTimes(2);

    const expireSpy = vi.spyOn(first.browserManager, 'expire').mockResolvedValue(undefined);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expireSpy).toHaveBeenCalledWith(10 * 60 * 1000);
  });

  it('swallows expiry errors raised by the background timer', async () => {
    vi.useFakeTimers();
    const { browserManager } = await import('./runtime');
    const expireSpy = vi
      .spyOn(browserManager, 'expire')
      .mockRejectedValue(new Error('expire failed'));

    await expect(vi.advanceTimersByTimeAsync(60_000)).resolves.not.toThrow();
    expect(expireSpy).toHaveBeenCalledWith(10 * 60 * 1000);
  });

  it('launches non-root browser, configures crash and popup handlers, and closes on stop', async () => {
    const main = createMockPage();
    const browserClose = vi.fn(async () => undefined);
    const newContext = vi.fn(async () => ({ newPage: vi.fn(async () => main.page) }));
    mocks.launch.mockResolvedValue({ newContext, close: browserClose });

    const { browserManager } = await import('./runtime');
    const id = await browserManager.start('admin-1');

    expect(mocks.prepareRootBrowser).not.toHaveBeenCalled();
    expect(mocks.launch).toHaveBeenCalledWith({
      executablePath: '/usr/bin/chromium',
      headless: true,
      chromiumSandbox: true,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: process.env.HOME ?? '/tmp',
        LANG: process.env.LANG ?? 'C.UTF-8',
      },
    });
    expect(newContext).toHaveBeenCalledWith({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: false,
    });

    // Crash handler closes the crashed page and swallows close failures.
    main.page.close.mockRejectedValueOnce(new Error('already closed'));
    main.pageHandlers.get('crash')?.();
    expect(main.page.close).toHaveBeenCalledOnce();

    // Popup handler closes other pages, ignores the main page, and swallows failures.
    const popup = { close: vi.fn(async () => undefined) };
    popup.close.mockRejectedValueOnce(new Error('popup gone'));
    main.contextHandlers.get('page')?.(main.page);
    expect(main.page.close).toHaveBeenCalledOnce();
    main.contextHandlers.get('page')?.(popup);
    expect(popup.close).toHaveBeenCalledOnce();

    await browserManager.stop(id, 'admin-1');
    expect(browserClose).toHaveBeenCalledOnce();
  });

  it('rewrites _blank http(s) links to _self in the init script and restores targets', async () => {
    vi.useFakeTimers();
    const main = createMockPage();
    mocks.launch.mockResolvedValue({
      newContext: vi.fn(async () => ({ newPage: vi.fn(async () => main.page) })),
      close: vi.fn(async () => undefined),
    });

    const { browserManager } = await import('./runtime');
    await browserManager.start('admin-1');

    let clickListener: ((event: { composedPath: () => unknown[] }) => void) | undefined;
    let baseTarget: string | undefined;
    vi.stubGlobal('HTMLAnchorElement', FakeAnchor);
    vi.stubGlobal('document', {
      addEventListener: vi.fn(
        (
          type: string,
          handler: (event: { composedPath: () => unknown[] }) => void,
          capture: boolean
        ) => {
          if (type === 'click' && capture) clickListener = handler;
        }
      ),
      querySelector: vi.fn((selector: string) =>
        selector === 'base' && baseTarget ? { target: baseTarget } : null
      ),
    });

    expect(main.initScripts).toHaveLength(1);
    main.initScripts[0]();
    expect(clickListener).toBeDefined();

    // Explicit _blank target is temporarily rewritten and then restored.
    const explicitBlank = new FakeAnchor('https:', '_BLANK');
    clickListener?.({ composedPath: () => [explicitBlank] });
    expect(explicitBlank.target).toBe('_self');
    vi.advanceTimersByTime(0);
    expect(explicitBlank.getAttribute('target')).toBe('_BLANK');

    // Inherited <base target="_blank"> is rewritten and attribute removed afterward.
    baseTarget = '_blank';
    const inheritedBlank = new FakeAnchor('http:');
    clickListener?.({ composedPath: () => [inheritedBlank] });
    expect(inheritedBlank.target).toBe('_self');
    vi.advanceTimersByTime(0);
    expect(inheritedBlank.getAttribute('target')).toBeNull();
    baseTarget = undefined;

    // Non-http(s) links are left untouched.
    const mailtoLink = new FakeAnchor('mailto:', '_blank');
    clickListener?.({ composedPath: () => [mailtoLink] });
    expect(mailtoLink.target).toBe('_blank');

    // If another handler mutates target before timeout, the init script does not overwrite it.
    const mutatedLink = new FakeAnchor('https:', '_blank');
    clickListener?.({ composedPath: () => [mutatedLink] });
    expect(mutatedLink.target).toBe('_self');
    mutatedLink.target = '_top';
    vi.advanceTimersByTime(0);
    expect(mutatedLink.target).toBe('_top');
  });

  it('closes the non-root browser when context creation or page configuration fails', async () => {
    const firstClose = vi.fn(async () => undefined);
    mocks.launch.mockResolvedValueOnce({
      newContext: vi.fn(async () => {
        throw new Error('context failed');
      }),
      close: firstClose,
    });

    const { browserManager } = await import('./runtime');
    await expect(browserManager.start('admin-1')).rejects.toThrow('context failed');
    expect(firstClose).toHaveBeenCalledOnce();

    const failingPage = createMockPage();
    failingPage.page.addInitScript.mockRejectedValueOnce(new Error('init failed'));
    const secondClose = vi.fn(async () => undefined);
    mocks.launch.mockResolvedValueOnce({
      newContext: vi.fn(async () => ({ newPage: vi.fn(async () => failingPage.page) })),
      close: secondClose,
    });

    await expect(browserManager.start('admin-1')).rejects.toThrow('init failed');
    expect(secondClose).toHaveBeenCalledOnce();
  });

  it('launches persistent context as root on Linux and cleans up on close and failure', async () => {
    setRuntimeIdentity('linux', 0);
    const cleanup = vi.fn(async () => undefined);
    mocks.prepareRootBrowser.mockResolvedValue({
      profile: '/tmp/browser-profile',
      wrapper: '/tmp/browser-wrapper.sh',
      cleanup,
    });

    // Reuses existing page[0] and still cleans up when context.close rejects.
    const existing = createMockPage();
    const contextClose = vi.fn(async () => {
      throw new Error('close boom');
    });
    mocks.launchPersistentContext.mockResolvedValueOnce({
      pages: () => [existing.page],
      newPage: vi.fn(),
      close: contextClose,
    });

    const { browserManager } = await import('./runtime');
    const id = await browserManager.start('root-admin');

    expect(mocks.prepareRootBrowser).toHaveBeenCalledWith('/usr/bin/chromium');
    expect(mocks.launchPersistentContext).toHaveBeenCalledWith('/tmp/browser-profile', {
      executablePath: '/tmp/browser-wrapper.sh',
      headless: true,
      chromiumSandbox: true,
      viewport: { width: 1280, height: 800 },
      acceptDownloads: false,
      env: { PATH: '/usr/bin:/bin', HOME: '/tmp/browser-profile', LANG: 'C.UTF-8' },
    });
    await expect(browserManager.stop(id, 'root-admin')).rejects.toThrow('close boom');
    expect(contextClose).toHaveBeenCalledOnce();
    expect(cleanup).toHaveBeenCalledOnce();

    // Creates a page when pages() is empty and cleans up if configurePage fails.
    const freshPage = createMockPage();
    freshPage.page.addInitScript.mockRejectedValueOnce(new Error('root init failed'));
    const newPage = vi.fn(async () => freshPage.page);
    const closeAfterInitError = vi.fn(async () => undefined);
    const cleanupAfterInitError = vi.fn(async () => undefined);
    mocks.prepareRootBrowser.mockResolvedValueOnce({
      profile: '/tmp/browser-profile-2',
      wrapper: '/tmp/browser-wrapper-2.sh',
      cleanup: cleanupAfterInitError,
    });
    mocks.launchPersistentContext.mockResolvedValueOnce({
      pages: () => [],
      newPage,
      close: closeAfterInitError,
    });

    await expect(browserManager.start('root-admin')).rejects.toThrow('root init failed');
    expect(newPage).toHaveBeenCalledOnce();
    expect(closeAfterInitError).toHaveBeenCalledOnce();
    expect(cleanupAfterInitError).toHaveBeenCalledOnce();

    // Cleans up if launchPersistentContext itself fails.
    const cleanupAfterLaunchError = vi.fn(async () => undefined);
    mocks.prepareRootBrowser.mockResolvedValueOnce({
      profile: '/tmp/browser-profile-3',
      wrapper: '/tmp/browser-wrapper-3.sh',
      cleanup: cleanupAfterLaunchError,
    });
    mocks.launchPersistentContext.mockRejectedValueOnce(new Error('launch failed'));

    await expect(browserManager.start('root-admin')).rejects.toThrow('launch failed');
    expect(cleanupAfterLaunchError).toHaveBeenCalledOnce();
  });
});
