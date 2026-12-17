import { authorizedAdminBrowser, noStoreJson } from '@/lib/cli/admin-auth';
import { readCliRequestBody } from '@/lib/cli/http';
import { changeCliTokenInput, createCliTokenInput } from '@/lib/cli/token-settings';
import {
  changeManagedCliToken,
  createManagedCliToken,
  environmentCliTokenStatus,
  listManagedCliTokens,
} from '@/lib/cli/token-store';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return authorizedAdminBrowser(
    request,
    async () =>
      noStoreJson({
        tokens: await listManagedCliTokens(),
        environmentToken: environmentCliTokenStatus(),
      }),
    'Could not load CLI tokens.'
  );
}

export function POST(request: Request) {
  return authorizedAdminBrowser(
    request,
    async () => {
      const input = createCliTokenInput.parse(await readCliRequestBody(request));
      return noStoreJson(await createManagedCliToken(input), 201);
    },
    'Could not create CLI token.'
  );
}

export function PATCH(request: Request) {
  return authorizedAdminBrowser(
    request,
    async () => {
      const input = changeCliTokenInput.parse(await readCliRequestBody(request));
      const result = await changeManagedCliToken(input);
      return result
        ? noStoreJson(result)
        : noStoreJson({ error: 'This token changed. Reload the list and try again.' }, 409);
    },
    'Could not update CLI token.'
  );
}
