import { execFile } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const run = promisify(execFile);
const managedBin = '/var/lib/servermon/bin';

export function browserCache(
  platform: NodeJS.Platform,
  uid: number | undefined,
  managed: boolean,
  configured: string | undefined
) {
  if (platform !== 'linux') return undefined;
  // The sandbox user cannot traverse root's home directory.
  if (uid === 0) return '/var/lib/servermon-browser';
  // install.sh provisions this directory, but does not create a service account home.
  if (managed && !configured) return join(managedBin, 'chromium');
  return undefined;
}

const sharedCache = browserCache(
  process.platform,
  process.getuid?.(),
  existsSync(managedBin),
  process.env.PLAYWRIGHT_BROWSERS_PATH
);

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
    // Preserve existing user-cache installations when switching service cache locations.
    sharedCache && process.getuid?.() !== 0 ? chromium.executablePath() : undefined,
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

// Playwright writes diagnostics to both streams. Never forward raw output, which
// can include proxy credentials, response bodies and private download URLs.
export function installationMessage(error: unknown): string {
  if (error instanceof ChromiumMissing)
    return 'The installer finished but no executable was found. Check that the cache allows execution.';
  const failure = error as
    | (NodeJS.ErrnoException & { stdout?: string; stderr?: string; killed?: boolean })
    | undefined;
  const info = [failure?.code, failure?.stdout, failure?.stderr, failure?.message].join(' ');
  if (/ENOSPC|EDQUOT/.test(info)) return 'Free disk space on the server and retry.';
  if (/EACCES|EPERM|EROFS|ENOTDIR/.test(info))
    return `The service needs permission to write to ${sharedCache ?? 'the Playwright cache'} and the temporary directory. Check the directory ownership and mount settings.`;
  if (/ENOTFOUND|EAI_AGAIN/.test(info))
    return 'DNS lookup failed. Check the server’s DNS and proxy settings.';
  if (/CERT_|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|certificate/i.test(info))
    return 'The server could not verify the download certificate. Check the system clock and trusted certificates.';
  if (failure?.killed || /ETIMEDOUT|timed out/i.test(info))
    return 'The Chromium download timed out. Check the server connection and retry.';
  const status = info.match(/server returned code (\d{3})\b/i)?.[1];
  if (status)
    return `The browser download returned HTTP ${status}. Check the server’s proxy and outbound access.`;
  if (/ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|closed connection/.test(info))
    return 'The download connection failed. Check the server’s outbound access to Playwright downloads.';
  if (/MODULE_NOT_FOUND|Cannot find module/.test(info))
    return 'The playwright-core installer is missing. Restore ServerMon dependencies and restart the service.';
  if (/not supported|unsupported platform/i.test(info))
    return 'Playwright has no compatible download for this host. Configure a system Chromium executable.';
  const code = typeof failure?.code === 'number' ? ` (exit ${failure.code})` : '';
  return `The Playwright installer failed${code}. Retry or configure a system Chromium executable.`;
}
