/**
 * Shared CLI bundle builder.
 *
 * The bundle is a single ESM file with every dependency inlined, so the
 * installed CLI needs only Node on the target machine. `scripts/build-cli.ts`
 * runs this to refresh the committed artifacts; the release contract check
 * rebuilds to a temp file and compares checksums to reject stale bundles.
 */
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/** pnpm scripts always run from the repository root. */
export const REPO_DIR = process.cwd();

export async function cliBundleName(version: string): Promise<string> {
  return `servermon-${version}.mjs`;
}

/** Bundle src/cli/main.ts into outfile and return the sha256 checksum. */
export async function buildCliBundle(outfile: string): Promise<string> {
  await mkdir(path.dirname(outfile), { recursive: true });
  await build({
    entryPoints: [path.join(REPO_DIR, 'src/cli/main.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    minify: true,
    outfile,
    // The TUI's ink devtools module is optional and never used by the CLI.
    alias: {
      'react-devtools-core': path.join(REPO_DIR, 'scripts/cli/react-devtools-core.stub.js'),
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
  return createHash('sha256')
    .update(await readFile(outfile))
    .digest('hex');
}
