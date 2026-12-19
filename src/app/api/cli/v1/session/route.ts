import { handleCliRequest } from '@/lib/cli/http';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return handleCliRequest(request, (credential) => ({
    data: { ...credential, revision: undefined },
  }));
}
