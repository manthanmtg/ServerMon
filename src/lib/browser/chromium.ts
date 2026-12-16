import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const run = promisify(execFile);
// The unprivileged browser user cannot traverse root's home directory.
const sharedCache =
  process.platform === 'linux' && process.getuid?.() === 0
    ? '/var/lib/servermon-browser'
    : undefined;

export class ChromiumMissing extends Error {
  constructor() {
    super('Chromium was not found on this server.');
  }
}

function managedPath() {
  const path = chromium.executablePath();
  if (!sharedCache) return path;
  // Keep the revision and platform-specific executable selected by Playwright.
  const relative = path.match(/\/(chromium-[^/]+\/.+)$/)?.[1];
  return relative ? join(sharedCache, relative) : undefined;
}

export async function executablePath(): Promise<string> {
  const candidates = [
    process.env.SERVERMON_CHROMIUM_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    managedPath(),
  ];
  for (const path of candidates) {
    if (!path) continue;
    try {
      await access(path, constants.X_OK);
      if ((await stat(path)).isFile()) return path;
    } catch {
      /* Try the next location. */
    }
  }
  throw new ChromiumMissing();
}

async function download() {
  try {
    await executablePath();
    return;
  } catch (error) {
    if (!(error instanceof ChromiumMissing)) throw error;
  }
  const resolve = createRequire(join(process.cwd(), 'package.json')).resolve;
  const cli = join(dirname(resolve('playwright-core/package.json')), 'cli.js');
  await run(process.execPath, [cli, 'install', 'chromium', '--no-shell'], {
    timeout: 300000,
    env: {
      ...process.env,
      PLAYWRIGHT_SKIP_BROWSER_GC: '1',
      ...(sharedCache ? { PLAYWRIGHT_BROWSERS_PATH: sharedCache } : {}),
    },
  });
  await executablePath();
}

let installing: Promise<void> | undefined;
export function installChromium() {
  installing ??= download().finally(() => {
    installing = undefined;
  });
  return installing;
}
