import { bundlePath, requestOrigin } from '@/lib/cli/release';

/**
 * GET /api/cli/bundle — install entrypoint.
 *
 * Returns HTTP 302 to the CLI bundle committed under `public/cli/`.
 * `curl -fsSL <server>/api/cli/bundle -o servermon.mjs` follows the redirect;
 * scripted installs can target the versioned asset directly.
 * `SERVERMON_CLI_BUNDLE_URL` may still point elsewhere (e.g. an internal
 * mirror). The response contains no token-bearing data.
 */
export function GET(request: Request) {
  const override = process.env.SERVERMON_CLI_BUNDLE_URL?.trim();
  const target = override ?? requestOrigin(request.url, request.headers) + bundlePath();
  return new Response(null, {
    status: 302,
    headers: {
      location: target,
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
    },
  });
}
