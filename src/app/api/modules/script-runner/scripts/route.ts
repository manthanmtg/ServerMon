import { scriptInput } from '@/lib/script-runner/schemas';
import { createSavedScript } from '@/lib/script-runner/scripts';
import { authorized, body, data } from '../_shared';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return authorized(request, async () => {
    const draft = await body(request, scriptInput);
    return data(await createSavedScript(draft), 201);
  });
}
