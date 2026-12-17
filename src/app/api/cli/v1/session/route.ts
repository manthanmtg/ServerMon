import { handleCliRequest } from '@/lib/cli/http';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return handleCliRequest(request, (credential) => ({
    data: {
      scope: credential.scope,
      permissions: credential.permissions,
      expiresAt: credential.expiresAt,
      ...('tokenName' in credential && { tokenName: credential.tokenName }),
    },
  }));
}
