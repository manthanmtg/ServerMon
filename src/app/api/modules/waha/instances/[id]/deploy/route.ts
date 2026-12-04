import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../../route';
import { deployWahaInstance } from '@/lib/waha/deploy';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:deploy');

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    // Fire-and-forget: the deploy can run for minutes (image pull, health
    // polling), so the route acknowledges immediately and errors are logged.
    void deployWahaInstance(id).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Failed to deploy WAHA instance';
      log.error('Background WAHA deploy failed', { error: message, id });
    });
    return NextResponse.json({ accepted: true, id }, { status: 202 });
  } catch (error) {
    log.error('Failed to enqueue WAHA deploy', error);
    return NextResponse.json({ error: 'Failed to enqueue WAHA deploy' }, { status: 500 });
  }
}
