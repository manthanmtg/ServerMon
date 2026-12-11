import { z } from 'zod';
import { parseCliInput } from '@/lib/cli/contract';
import { pollDeviceLogin } from '@/lib/cli/device-login';
import { handlePublicCliRequest, readCliRequestBody } from '@/lib/cli/http';
import { CLI_DEVICE_CODE_PATTERN } from '@/lib/cli/token-settings';

export const dynamic = 'force-dynamic';

const pollSchema = z.strictObject({
  deviceCode: z.string().regex(CLI_DEVICE_CODE_PATTERN),
});

export function POST(request: Request) {
  return handlePublicCliRequest(request, async () => {
    const body = parseCliInput(pollSchema, await readCliRequestBody(request));
    return { data: await pollDeviceLogin({ deviceCode: body.deviceCode }) };
  });
}
