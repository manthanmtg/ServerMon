/**
 * CLI client release metadata — fully app-dependent.
 *
 * The CLI bundle and installer are committed under `public/cli/` and served
 * as static assets by the Next server itself. There is no package index and
 * no external release host: installation is
 * `curl -fsSL https://<server>/cli/install.sh | sh -s -- <server>`
 * and `/api/cli/bundle` is a redirect entrypoint for curl-based flows.
 * `SERVERMON_CLI_BUNDLE_URL` may point elsewhere (e.g. an internal mirror).
 *
 * Build and refresh the artifacts with `pnpm cli:build`. A release test pins
 * the committed artifacts against package.json so a version bump cannot
 * silently serve a stale bundle.
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { CLI_CLIENT_VERSION } from './contract';

/** Static asset directory (relative to the server origin). */
export const CLI_ASSET_DIR = '/cli';

export function bundleFilename(version: string = CLI_CLIENT_VERSION): string {
  return `servermon-${version}.mjs`;
}

export function bundlePath(version: string = CLI_CLIENT_VERSION): string {
  return `${CLI_ASSET_DIR}/${bundleFilename(version)}`;
}

export function installerPath(): string {
  return `${CLI_ASSET_DIR}/install.sh`;
}

const ALLOWED_PROTOCOLS = new Set(['http', 'https']);
const SAFE_HOST_PATTERN = /^[a-zA-Z0-9.\-:[\]]+$/;

function firstHeaderValue(value: string | null): string | null {
  const first = value?.split(',')[0]?.trim();
  return first || null;
}

function parseOriginCandidate(proto: string, rawHost: string | null): string | null {
  if (!rawHost || !SAFE_HOST_PATTERN.test(rawHost)) {
    return null;
  }
  try {
    const parsed = new URL(`${proto}://${rawHost}`);
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.pathname !== '/' ||
      parsed.search !== '' ||
      parsed.hash !== ''
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Derive the public origin of this deployment from the request. Honors the
 * standard forwarding headers set by reverse proxies so redirects resolve to
 * the URL the user actually typed, while rejecting non-http(s) schemes and
 * malformed or injection-bearing host values.
 */
export function requestOrigin(url: string, headers: { get(name: string): string | null }): string {
  const forwardedProto = firstHeaderValue(headers.get('x-forwarded-proto'))?.toLowerCase();
  let fallbackProto = 'https';
  let fallbackOrigin = 'https://localhost';

  try {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
      fallbackProto = parsedUrl.protocol.slice(0, -1);
      fallbackOrigin = parsedUrl.origin;
    }
  } catch {
    // Keep default HTTPS origin fallback when request URL is unparseable.
  }

  const proto =
    forwardedProto && ALLOWED_PROTOCOLS.has(forwardedProto) ? forwardedProto : fallbackProto;

  const forwardedHostOrigin = parseOriginCandidate(
    proto,
    firstHeaderValue(headers.get('x-forwarded-host'))
  );
  if (forwardedHostOrigin) {
    return forwardedHostOrigin;
  }

  const hostOrigin = parseOriginCandidate(proto, firstHeaderValue(headers.get('host')));
  if (hostOrigin) {
    return hostOrigin;
  }

  return fallbackOrigin;
}

export interface CliReleaseInfo {
  version: string;
  bundlePath: string;
  bundleUrl: string;
  installerPath: string;
  installerUrl: string;
  bundleSha256: string | null;
  installCommand: string;
  verifyCommand: string | null;
}

async function fileSha256(relativePath: string): Promise<string | null> {
  try {
    const bytes = await readFile(path.join(process.cwd(), 'public', relativePath));
    return createHash('sha256').update(bytes).digest('hex');
  } catch {
    // Artifact missing from this deployment (e.g. serverless bundle without
    // static assets): degrade gracefully instead of failing the endpoint.
    return null;
  }
}

/** Everything a client needs to install and verify the matching CLI build. */
export async function getCliReleaseInfo(origin: string): Promise<CliReleaseInfo> {
  const bundleSha256 = await fileSha256(bundlePath());
  const bundleUrl = `${origin}${bundlePath()}`;
  const installerUrl = `${origin}${installerPath()}`;
  return {
    version: CLI_CLIENT_VERSION,
    bundlePath: bundlePath(),
    bundleUrl,
    installerPath: installerPath(),
    installerUrl,
    bundleSha256,
    installCommand: `curl -fsSL ${installerUrl} | sh -s -- ${origin}`,
    verifyCommand: bundleSha256
      ? `node -e 'console.log(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(process.argv[1])).digest("hex"))' ${bundleFilename()} # expect ${bundleSha256}`
      : null,
  };
}
