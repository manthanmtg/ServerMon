/**
 * Build the self-contained CLI bundle served by the app.
 *
 * The bundle is a single ESM file with every dependency inlined, so the
 * installed CLI needs only Node on the target machine. The artifact is
 * committed under public/cli/ and served by the Next server itself; see
 * src/lib/cli/release.ts. A release test pins the artifact against the
 * package.json version, so a version bump without a refreshed bundle fails CI.
 *
 * Rebuild after changing CLI sources or bumping the version:
 *   pnpm cli:build
 */
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

async function main() {
  const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const version = JSON.parse(await readFile(path.join(repoDir, 'package.json'), 'utf8')).version;
  const publicCliDir = path.join(repoDir, 'public', 'cli');
  const bundleName = `servermon-${version}.mjs`;

  await mkdir(publicCliDir, { recursive: true });
  // Remove stale versioned bundles but keep committed assets like install.sh.
  for (const entry of await readdir(publicCliDir)) {
    if (entry.startsWith('servermon-')) await rm(path.join(publicCliDir, entry));
  }

  const outfile = path.join(publicCliDir, bundleName);
  await build({
    entryPoints: [path.join(repoDir, 'src/cli/main.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    minify: true,
    outfile,
    // The TUI's ink devtools module is optional and never used by the CLI.
    alias: {
      'react-devtools-core': path.join(repoDir, 'scripts/cli/react-devtools-core.stub.js'),
    },
    banner: {
      // ESM output: some bundled CJS dependencies still call require at runtime.
      js: [
        '#!/usr/bin/env node',
        "import { createRequire } from 'node:module';",
        'const require = createRequire(import.meta.url);',
      ].join('\n'),
    },
  });

  const bytes = await stat(outfile);
  const checksum = createHash('sha256')
    .update(await readFile(outfile))
    .digest('hex');
  await writeFile(path.join(publicCliDir, `${bundleName}.sha256`), `${checksum}\n`);
  process.stdout.write(`Built public/cli/${bundleName} (${Math.round(bytes.size / 1024)} KiB)\n`);
  process.stdout.write(`sha256 ${checksum}\n`);
}

void main();
