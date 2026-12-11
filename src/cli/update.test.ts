/** @vitest-environment node */
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLI_CLIENT_VERSION, CliError } from '../lib/cli/contract';
import { compareClientVersions, runUpdateSelfFrom } from './update';

const oldVersion = '0.0.9';
const serverVersion = '9.9.9';
// The installed CLI is ESM. Use an import so this catches invalid staging extensions.
const fakeBundle = [
  '#!/usr/bin/env node',
  'import { stdout } from "node:process";',
  'if (process.argv.includes("--version") && process.argv.includes("--format=json")) {',
  `  stdout.write(JSON.stringify({ success: true, data: { version: '${serverVersion}' } }));`,
  '} else { process.exit(1); }',
  '',
].join('\n');

let root: string;
let bundleDir: string;
let binDir: string;
let launcherPath: string;
let server: Server;
let serverUrl: string;
let bundleBody: string;
let info: Record<string, unknown>;

function startServer() {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/cli/install-info') {
      if (info.redirect) {
        response.statusCode = 302;
        response.setHeader('location', serverUrl + '/elsewhere');
        response.end();
        return;
      }
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ success: true, data: info }));
      return;
    }
    if (url.pathname === '/cli/servermon-' + serverVersion + '.mjs') {
      response.setHeader('content-type', 'text/javascript');
      response.end(bundleBody);
      return;
    }
    response.statusCode = 404;
    response.end('nope');
  });
  return new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
}

function updateError(runner: Promise<unknown>) {
  return runner.then(
    () => {
      throw new Error('expected the update to fail');
    },
    (error: unknown) => error
  );
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'servermon-update-'));
  bundleDir = path.join(root, 'lib', 'servermon');
  binDir = path.join(root, 'bin');
  await mkdir(bundleDir, { recursive: true });
  await mkdir(binDir, { recursive: true });
  const current = path.join(bundleDir, `servermon-${oldVersion}.mjs`);
  await writeFile(current, '// old bundle\n');
  launcherPath = path.join(binDir, 'servermon');
  await writeFile(launcherPath, `#!/bin/sh\nexec node "${current}" "$@"\n`);
  await chmod(launcherPath, 0o755);
  bundleBody = fakeBundle;
  const sha256 = createHash('sha256').update(bundleBody).digest('hex');
  info = {
    version: serverVersion,
    bundlePath: '/cli/servermon-' + serverVersion + '.mjs',
    bundleSha256: sha256,
  };
  await startServer();
  serverUrl = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  info = {
    ...info,
    bundleUrl: serverUrl + '/cli/servermon-' + serverVersion + '.mjs',
  };
});

afterEach(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

describe('compareClientVersions', () => {
  it('compares numeric triples and rejects unreadable versions', () => {
    expect(compareClientVersions('0.1.0', '0.2.0')).toBe(-1);
    expect(compareClientVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareClientVersions('0.10.0', '0.9.0')).toBe(1);
    expect(compareClientVersions('0.1.0', 'next')).toBeNull();
  });
});

describe('runUpdateSelfFrom', () => {
  it('replaces the installed bundle, rewrites the launcher, and prunes old versions', async () => {
    const result = (await runUpdateSelfFrom(serverUrl, false, false, {
      argv1: path.join(bundleDir, `servermon-${oldVersion}.mjs`),
      binDirs: [binDir],
    })) as { updated: boolean; path: string; launchers: string[] };
    expect(result.updated).toBe(true);
    expect(result.path).toBe(path.join(bundleDir, `servermon-${serverVersion}.mjs`));
    expect(result.launchers).toEqual([launcherPath]);
    const entries = await readdir(bundleDir);
    expect(entries).toEqual([`servermon-${serverVersion}.mjs`]);
    const launcher = await readFile(launcherPath, 'utf8');
    expect(launcher).toContain(`servermon-${serverVersion}.mjs`);
    expect(launcher).not.toContain(oldVersion);
    await expect(readFile(result.path, 'utf8')).resolves.toBe(fakeBundle);
  });

  it('reports up to date without downloading when the server is not newer', async () => {
    info = { ...info, version: CLI_CLIENT_VERSION };
    const result = (await runUpdateSelfFrom(serverUrl, false, false, {
      argv1: path.join(bundleDir, `servermon-${oldVersion}.mjs`),
    })) as { upToDate: boolean; updated: boolean };
    expect(result).toMatchObject({ upToDate: true, updated: false });
    const entries = await readdir(bundleDir);
    expect(entries).toEqual([`servermon-${oldVersion}.mjs`]);
  });

  it('reports an available update with --check without installing', async () => {
    const result = (await runUpdateSelfFrom(serverUrl, true, false, {
      argv1: path.join(bundleDir, `servermon-${oldVersion}.mjs`),
    })) as { updateAvailable: boolean; bundleSha256: string | null };
    expect(result.updateAvailable).toBe(true);
    expect(result.bundleSha256).toMatch(/^[0-9a-f]{64}$/);
    const entries = await readdir(bundleDir);
    expect(entries).toEqual([`servermon-${oldVersion}.mjs`]);
  });

  it('refuses a checksum mismatch and keeps the previous version', async () => {
    info = { ...info, bundleSha256: '0'.repeat(64) };
    const error = (await updateError(
      runUpdateSelfFrom(serverUrl, false, false, {
        argv1: path.join(bundleDir, `servermon-${oldVersion}.mjs`),
      })
    )) as CliError;
    expect(error.code).toBe('CHECKSUM_MISMATCH');
    const entries = await readdir(bundleDir);
    expect(entries).toEqual([`servermon-${oldVersion}.mjs`]);
  });

  it('refuses to install without a published checksum', async () => {
    info = { ...info, bundleSha256: null };
    const error = (await updateError(
      runUpdateSelfFrom(serverUrl, false, false, {
        argv1: path.join(bundleDir, `servermon-${oldVersion}.mjs`),
      })
    )) as CliError;
    expect(error.code).toBe('INCOMPATIBLE_VERSION');
    expect(error.message).toMatch(/checksum/i);
  });

  it('refuses a redirected install-info response', async () => {
    info = { ...info, redirect: true };
    const error = (await updateError(
      runUpdateSelfFrom(serverUrl, false, false, {
        argv1: path.join(bundleDir, `servermon-${oldVersion}.mjs`),
      })
    )) as CliError;
    expect(error.code).toBe('INCOMPATIBLE_VERSION');
    expect(error.message).toMatch(/redirect/i);
  });

  it('rejects a downloaded bundle that fails the smoke test', async () => {
    bundleBody = 'process.exit(2)';
    info = {
      ...info,
      bundleSha256: createHash('sha256').update(bundleBody).digest('hex'),
    };
    const error = (await updateError(
      runUpdateSelfFrom(serverUrl, false, false, {
        argv1: path.join(bundleDir, `servermon-${oldVersion}.mjs`),
      })
    )) as CliError;
    expect(error.code).toBe('INTERNAL_ERROR');
    expect(error.message).toMatch(/previous version is intact/);
    const entries = await readdir(bundleDir);
    expect(entries).toEqual([`servermon-${oldVersion}.mjs`]);
  });

  it('refuses to run from a source checkout', async () => {
    const error = (await updateError(
      runUpdateSelfFrom(serverUrl, false, false, {
        argv1: path.join(root, 'src', 'cli', 'main.ts'),
      })
    )) as CliError;
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toMatch(/source checkout/);
  });
});
