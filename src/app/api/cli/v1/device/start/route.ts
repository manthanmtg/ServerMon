import { z } from 'zod';
import { CLI_API_VERSION, parseCliInput } from '@/lib/cli/contract';
import { DEVICE_POLL_INTERVAL_SECONDS, startDeviceLogin } from '@/lib/cli/device-login';
import { handlePublicCliRequest, readCliRequestBody } from '@/lib/cli/http';
import { CLI_DEVICE_CODE_PATTERN } from '@/lib/cli/token-settings';

export const dynamic = 'force-dynamic';

const startSchema = z.strictObject({
  deviceCode: z.string().regex(CLI_DEVICE_CODE_PATTERN),
  userCode: z.string().trim().min(1).max(16).optional(),
});

export function POST(request: Request) {
  return handlePublicCliRequest(request, async () => {
    const body = parseCliInput(startSchema, await readCliRequestBody(request));
    const started = await startDeviceLogin({
      deviceCode: body.deviceCode,
      userCode: body.userCode,
    });
    return {
      status: 201,
      data: {
        apiMajor: CLI_API_VERSION,
        userCode: started.userCode,
        verificationPath: '/cli/device',
        expiresAt: started.metadata.expiresAt,
        intervalSeconds: DEVICE_POLL_INTERVAL_SECONDS,
      },
    };
  });
}
