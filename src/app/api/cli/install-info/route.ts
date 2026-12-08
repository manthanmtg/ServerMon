import { getCliReleaseInfo, requestOrigin } from '@/lib/cli/release';

/**
 * GET /api/cli/install-info — machine-readable install metadata.
 *
 * No authentication: the command runs before a token exists, and the
 * response contains only artifact paths, checksums and the client version.
 * URLs are built from the request origin (forwarding headers honored) so
 * the returned commands install from *this* server.
 */
export async function GET(request: Request) {
  const requestId = crypto.randomUUID();
  const headers = {
    'cache-control': 'private, no-store',
    'x-request-id': requestId,
  };
  const origin = requestOrigin(request.url, request.headers);
  const info = await getCliReleaseInfo(origin);
  return Response.json(
    {
      success: true,
      data: info,
      meta: { requestId },
    },
    { headers }
  );
}
