import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';
import { requestSystemReboot } from '@/lib/system-reboot';

const logger = createLogger('api:system:reboot');

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // The browser reports the request immediately. The shared service logs failures.
    void requestSystemReboot().catch(() => undefined);

    return NextResponse.json({
      message: 'Reboot command issued successfully. The system will restart shortly.',
      status: 'success',
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    logger.error(`Reboot error: ${message}`);
    return NextResponse.json(
      { error: 'Failed to issue reboot command', details: message },
      { status: 500 }
    );
  }
}
