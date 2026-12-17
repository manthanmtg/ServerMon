import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { exchange } from '@/lib/databases/explorerOrigin';
import { DatabaseFault } from '@/lib/databases/runtime';
export const dynamic = 'force-dynamic';
const log = createLogger('api:databases:explore:exchange');
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    return await exchange(request, (await params).id);
  } catch (error) {
    if (error instanceof DatabaseFault)
      return NextResponse.json({ error: error.message }, { status: error.status });
    log.error('Explorer handoff unavailable');
    return NextResponse.json({ error: 'Explorer handoff unavailable' }, { status: 503 });
  }
}
