import { authorizedAdminBrowser, noStoreJson } from '@/lib/cli/admin-auth';
import { denyDeviceLogin } from '@/lib/cli/device-login';
import { readCliRequestBody } from '@/lib/cli/http';
import { denyCliDeviceInput } from '@/lib/cli/token-settings';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return authorizedAdminBrowser(
    request,
    async () => {
      const input = denyCliDeviceInput.parse(await readCliRequestBody(request));
      return noStoreJson({ metadata: await denyDeviceLogin(input.userCode) });
    },
    'Could not deny device login.'
  );
}
