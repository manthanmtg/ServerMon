import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../../../route';
import { runWahaSessionAction } from '@/lib/waha/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:actions');

const ActionSchema = z.object({
  session: z.string().min(1).max(120),
  action: z.enum(['start', 'stop', 'restart', 'logout', 'qr']),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const body = await request.json();
    const parsed = ActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const result = await runWahaSessionAction(id, parsed.data.session, parsed.data.action);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to run WAHA session action';
    log.error('WAHA session action failed', message);
    // Instance lookups 404; WAHA client failures surface as 502 Bad Gateway.
    const status = message.includes('not found') ? 404 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}
