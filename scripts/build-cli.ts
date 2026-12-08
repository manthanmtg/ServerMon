/**
 * Build the self-contained CLI bundle served by the app.
 *
 * The artifact is committed under public/cli/ and served by the Next server
 * itself; see src/lib/cli/release.ts. A release test pins the artifact against
 * the package.json version, and the release contract check rejects a stale
 * bundle, so a version bump or CLI change without a refreshed bundle fails CI.
 *
 * Rebuild after changing CLI sources or bumping the version:
 *   pnpm cli:build
 */
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cliBundleName, buildCliBundle, REPO_DIR } from './cli/build-cli-bundle';

async function main() {
  const version = JSON.parse(await readFile(path.join(REPO_DIR, 'package.json'), 'utf8')).version;
  const publicCliDir = path.join(REPO_DIR, 'public', 'cli');
  const bundleName = await cliBundleName(version);

  await mkdir(publicCliDir, { recursive: true });
  // Remove stale versioned bundles but keep committed assets like install.sh.
  for (const entry of await readdir(publicCliDir)) {
    if (entry.startsWith('servermon-')) await rm(path.join(publicCliDir, entry));
  }

  const outfile = path.join(publicCliDir, bundleName);
  const checksum = await buildCliBundle(outfile);
  await writeFile(path.join(publicCliDir, `${bundleName}.sha256`), `${checksum}\n`);
  process.stdout.write(`Built public/cli/${bundleName}\n`);
  process.stdout.write(`sha256 ${checksum}\n`);
}

void main();
