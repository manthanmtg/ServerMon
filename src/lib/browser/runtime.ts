import { access } from 'node:fs/promises';
import { chromium, type Page } from 'playwright-core';
import { prepareRootBrowser } from './root-launch';
import { BrowserSessionManager } from './session-manager';

export interface BrowserResource {
  page: Page;
  close(): Promise<void>;
}

async function executablePath(): Promise<string> {
  const candidates = [
    process.env.SERVERMON_CHROMIUM_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter((path): path is string => Boolean(path));
  for (const path of candidates) {
    try {
      await access(path);
      return path;
    } catch {
      /* Try the next location. */
    }
  }
  throw new Error('Chromium was not found. Install Chromium or set SERVERMON_CHROMIUM_PATH.');
}

async function launchBrowser(): Promise<BrowserResource> {
  const executable = await executablePath();
  if (process.platform === 'linux' && process.getuid?.() === 0) {
    const prepared = await prepareRootBrowser(executable);
    try {
      const context = await chromium.launchPersistentContext(prepared.profile, {
        executablePath: prepared.wrapper,
        headless: true,
        chromiumSandbox: true,
        viewport: { width: 1280, height: 800 },
        acceptDownloads: false,
        env: { PATH: '/usr/bin:/bin', HOME: prepared.profile, LANG: 'C.UTF-8' },
      });
      const page = context.pages()[0] ?? (await context.newPage());
      context.on('page', (popup) => {
        if (popup !== page) void popup.close();
      });
      return {
        page,
        close: async () => {
          try {
            await context.close();
          } finally {
            await prepared.cleanup();
          }
        },
      };
    } catch (error) {
      await prepared.cleanup();
      throw error;
    }
  }
  const browser = await chromium.launch({
    executablePath: executable,
    headless: true,
    chromiumSandbox: true,
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: process.env.HOME ?? '/tmp',
      LANG: process.env.LANG ?? 'C.UTF-8',
    },
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: false,
    });
    const page = await context.newPage();
    context.on('page', (popup) => {
      if (popup !== page) void popup.close();
    });
    return { page, close: () => browser.close() };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

const globalBrowser = globalThis as typeof globalThis & {
  servermonBrowserManager?: BrowserSessionManager<BrowserResource>;
};
export const browserManager = (globalBrowser.servermonBrowserManager ??= new BrowserSessionManager(
  launchBrowser
));
const timer = setInterval(() => {
  void browserManager.expire(10 * 60 * 1000).catch(() => {});
}, 60_000);
timer.unref();
