/**
 * `servermon update-self` — self-update from the connected server.
 *
 * Fetches the server's public install metadata, compares versions, downloads
 * the CLI bundle, verifies its SHA-256 against the server-published checksum,
 * smoke-tests the new bundle, and replaces the installed one in place.
 *
 * Nothing is replaced before the downloaded bundle passes checksum and a
 * `--version` smoke test, so a failed update leaves the previous install
 * intact. Tokens are unaffected: credentials live in the config directory
 * and on the server.
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { CLI_CLIENT_VERSION, CliError } from '../lib/cli/contract';
import { resolveCredentials } from './contexts';
import type { CliArgs } from './arguments';

const execFileAsync = promisify(execFile);
const INSTALL_INFO_TIMEOUT = 15_000;
const DOWNLOAD_TIMEOUT = 120_000;
const SMOKE_TEST_TIMEOUT = 15_000;
const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;
const BUNDLE_PATTERN = /^servermon-\d+\.\d+\.\d+\.mjs$/;

interface InstallInfo {
  version: string;
  bundleUrl: string;
  bundleSha256: string | null;
}

interface UpdateOptions {
  argv1?: string;
  fetchImpl?: typeof fetch;
  binDirs?: readonly string[];
}

/** Numeric triple compare; null when a version is not x.y.z. */
export function compareClientVersions(left: string, right: string): number | null {
  const parse = (version: string) => {
    const parts = version.split('.');
    if (parts.length !== 3 || parts.some((part) => !/^\d+$/.test(part))) return null;
    return parts.map((part) => Number(part));
  };
  const a = parse(left);
  const b = parse(right);
  if (!a || !b) return null;
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

async function fetchInstallInfo(
  server: string,
  fetchImpl: typeof fetch = fetch
): Promise<InstallInfo> {
  let response: Response;
  try {
    response = await fetchImpl(server.replace(/\/$/, '') + '/api/cli/install-info', {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(INSTALL_INFO_TIMEOUT),
      headers: { accept: 'application/json' },
    });
  } catch {
    throw new CliError('TRANSPORT_ERROR', 'Could not reach the ServerMon instance.');
  }
  if (response.status >= 300 && response.status < 400) {
    throw new CliError(
      'INCOMPATIBLE_VERSION',
      'The server redirected the update request; refusing.'
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new CliError('INCOMPATIBLE_VERSION', 'The server did not return CLI install metadata.');
  }
  if (response.status !== 200 || (body as { success?: unknown })?.success !== true) {
    throw new CliError(
      'INCOMPATIBLE_VERSION',
      'The server returned an unreadable install metadata response.'
    );
  }
  const info = (body as { data?: Partial<InstallInfo> }).data ?? {};
  if (
    typeof info.version !== 'string' ||
    !info.version ||
    typeof info.bundleUrl !== 'string' ||
    !info.bundleUrl
  ) {
    throw new CliError('INCOMPATIBLE_VERSION', 'The server returned incomplete install metadata.');
  }
  return {
    version: info.version,
    bundleUrl: info.bundleUrl,
    bundleSha256: typeof info.bundleSha256 === 'string' ? info.bundleSha256 : null,
  };
}

async function downloadBundle(
  bundleUrl: string,
  sha256: string | null,
  destination: string,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  if (!sha256) {
    throw new CliError(
      'INCOMPATIBLE_VERSION',
      'The server did not publish a checksum for this bundle; refusing to install unverified bytes.'
    );
  }
  let response: Response;
  try {
    response = await fetchImpl(bundleUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT),
    });
  } catch {
    throw new CliError('TRANSPORT_ERROR', 'Could not download the CLI bundle.');
  }
  if (!response.ok || !response.body) {
    throw new CliError('TRANSPORT_ERROR', 'Could not download the CLI bundle.');
  }
  const digest = createHash('sha256');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BUNDLE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new CliError('INPUT_TOO_LARGE', 'The CLI bundle download exceeds 64 MiB.');
      }
      digest.update(value);
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const actual = digest.digest('hex');
  if (actual !== sha256) {
    throw new CliError('CHECKSUM_MISMATCH', 'Bundle checksum mismatch; refusing to install.', [
      'expected ' + sha256,
      'got ' + actual,
    ]);
  }
  await writeFile(destination, Buffer.concat(chunks));
}

function bundleLocation(argv1: string | undefined): { directory: string; current: string } {
  const running = argv1 ?? process.argv[1] ?? '';
  if (!running || !BUNDLE_PATTERN.test(path.basename(running))) {
    throw new CliError(
      'INVALID_INPUT',
      'update-self replaces an installed CLI bundle. This command is running from a source checkout; update with git and pnpm instead.'
    );
  }
  return { directory: path.dirname(path.resolve(running)), current: path.resolve(running) };
}

async function smokeTestBundle(bundlePath: string, expectedVersion: string): Promise<void> {
  let stdout = '';
  try {
    const result = await execFileAsync(
      process.execPath,
      [bundlePath, '--version', '--format=json'],
      { timeout: SMOKE_TEST_TIMEOUT, encoding: 'utf8' }
    );
    stdout = result.stdout;
  } catch {
    throw new CliError(
      'INTERNAL_ERROR',
      'The downloaded bundle did not run correctly; the previous version is intact.'
    );
  }
  try {
    const parsed = JSON.parse(stdout) as { data?: { version?: unknown } };
    if (parsed?.data?.version !== expectedVersion) throw new Error('version mismatch');
  } catch {
    throw new CliError(
      'INTERNAL_ERROR',
      'The downloaded bundle reported the wrong version; the previous version is intact.'
    );
  }
}

function launcherCandidates(
  directory: string,
  current: string,
  extraBinDirs: readonly string[] = []
): string[] {
  const binDirs = [
    ...extraBinDirs,
    process.env.SERVERMON_CLI_BIN ?? null,
    path.join(homedir(), '.local', 'bin'),
    '/usr/local/bin',
  ].filter((candidate): candidate is string => Boolean(candidate));
  // A launcher is only ours when it execs this exact bundle.
  return binDirs
    .map((binDir) => path.join(binDir, 'servermon'))
    .filter((candidate) => candidate !== directory && candidate !== current);
}

async function rewriteLaunchers(
  oldBundle: string,
  newBundle: string,
  binDirs: readonly string[] = []
): Promise<string[]> {
  const rewritten: string[] = [];
  for (const candidate of launcherCandidates(path.dirname(oldBundle), oldBundle, binDirs)) {
    let content: string;
    try {
      content = await readFile(candidate, 'utf8');
    } catch {
      continue;
    }
    if (!content.includes(oldBundle)) continue;
    await writeFile(candidate, content.split(oldBundle).join(newBundle));
    await chmod(candidate, 0o755);
    rewritten.push(candidate);
  }
  return rewritten;
}

export async function runUpdateSelf(
  args: CliArgs,
  machine: boolean,
  options: UpdateOptions = {}
): Promise<unknown> {
  // The local precondition is checked before any network or credential work so
  // a source checkout gets the actionable message regardless of context state.
  const location = bundleLocation(options.argv1);
  const credentials = await resolveCredentials(args.values.context);
  return runUpdateSelfFrom(
    credentials.server,
    args.values.check === true,
    machine,
    options,
    location
  );
}

export async function runUpdateSelfFrom(
  server: string,
  checkOnly: boolean,
  machine: boolean,
  options: UpdateOptions = {},
  location = bundleLocation(options.argv1)
): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const info = await fetchInstallInfo(server, fetchImpl);
  const currentVersion = CLI_CLIENT_VERSION;
  const comparison = compareClientVersions(currentVersion, info.version);
  if (comparison === null) {
    throw new CliError(
      'INCOMPATIBLE_VERSION',
      'The server reported an unreadable client version (' + info.version + ').'
    );
  }

  if (comparison >= 0) {
    return {
      installedVersion: currentVersion,
      serverVersion: info.version,
      upToDate: true,
      updated: false,
    };
  }

  if (checkOnly) {
    return {
      installedVersion: currentVersion,
      serverVersion: info.version,
      upToDate: false,
      updateAvailable: true,
      bundleUrl: info.bundleUrl,
      bundleSha256: info.bundleSha256,
    };
  }

  if (!machine) {
    process.stderr.write(
      'Updating ' + currentVersion + ' -> ' + info.version + ' (verified download)…\n'
    );
  }

  const { directory, current } = location;
  const bundleName = 'servermon-' + info.version + '.mjs';
  const destination = path.join(directory, bundleName);
  await mkdir(directory, { recursive: true });
  const staging = await mkdtemp(path.join(directory, '.servermon-update-'));
  const temporary = path.join(staging, bundleName);
  try {
    await downloadBundle(info.bundleUrl, info.bundleSha256, temporary, fetchImpl);
    await smokeTestBundle(temporary, info.version);
    await chmod(temporary, 0o755);
    await rename(temporary, destination);
  } finally {
    await rm(staging, { force: true, recursive: true });
  }

  const launchers = await rewriteLaunchers(current, destination, options.binDirs ?? []);
  // Keep the previous executable until its launchers point to the new bundle.
  for (const entry of await readdir(directory)) {
    if (entry !== bundleName && BUNDLE_PATTERN.test(entry)) {
      await rm(path.join(directory, entry), { force: true });
    }
  }

  if (!machine) {
    process.stderr.write(
      'Updated to servermon ' + info.version + '. Restart running shells or CI jobs.\n'
    );
    process.stderr.write(
      'Tokens are unaffected: credentials live in your config directory and on the server.\n'
    );
  }
  return {
    installedVersion: currentVersion,
    serverVersion: info.version,
    upToDate: true,
    updated: true,
    path: destination,
    launchers,
  };
}
