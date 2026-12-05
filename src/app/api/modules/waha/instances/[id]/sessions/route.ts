import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../../route';
import { WahaHttpError } from '@/lib/waha/client';
import { getWahaInstanceSessions } from '@/lib/waha/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:sessions');

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const snapshot = await getWahaInstanceSessions(id);
    return NextResponse.json(snapshot);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to fetch WAHA sessions';
    log.error('Failed to fetch WAHA sessions', error);
    // Prefer the typed WAHA client status; instance lookups still map via
    // message text. Other failures are server errors — the service already
    // folds upstream WAHA failures into the snapshot itself.
    const status =
      error instanceof WahaHttpError
        ? error.statusCode === 404
          ? 404
          : 502
        : message.includes('not found')
          ? 404
          : 500;
    return NextResponse.json(
      { error: status === 500 ? 'Failed to fetch WAHA sessions' : message },
      { status }
    );
  }
}
