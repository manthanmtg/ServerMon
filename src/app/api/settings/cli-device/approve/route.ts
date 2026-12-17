import { authorizedAdminBrowser, noStoreJson } from '@/lib/cli/admin-auth';
import { approveDeviceLogin } from '@/lib/cli/device-login';
import { readCliRequestBody } from '@/lib/cli/http';
import { approveCliDeviceInput } from '@/lib/cli/token-settings';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return authorizedAdminBrowser(
    request,
    async (principal) => {
      const input = approveCliDeviceInput.parse(await readCliRequestBody(request));
      return noStoreJson({ metadata: await approveDeviceLogin(input, principal) });
    },
    'Could not approve device login.'
  );
}
