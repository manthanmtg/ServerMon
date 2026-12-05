import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../../route';
import { checkWahaInstanceHealth } from '@/lib/waha/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:test');

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const result = await checkWahaInstanceHealth(id);
    return NextResponse.json(result);
  } catch (error) {
    log.error('WAHA health check failed', error);
    const message = error instanceof Error ? error.message : 'Failed to check WAHA health';
    const status = message.includes('not found') ? 404 : 500;
    // Generic 500 message: raw driver/internal error text never reaches clients.
    return NextResponse.json(
      { error: status === 500 ? 'Failed to check WAHA health' : message },
      { status }
    );
  }
}
