import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';
import { WahaCreateSchema, createWahaInstance, listWahaInstances } from '@/lib/waha/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:instances');

export async function requireAdmin(): Promise<boolean> {
  const session = (await getSession()) as { user?: { role?: string } } | null;
  return Boolean(session?.user?.role === 'admin');
}

export async function GET() {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const instances = await listWahaInstances();
    return NextResponse.json({ instances });
  } catch (error) {
    log.error('Failed to list WAHA instances', error);
    return NextResponse.json({ error: 'Failed to list WAHA instances' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const body = await request.json();
    const parsed = WahaCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const instance = await createWahaInstance(parsed.data);
    return NextResponse.json({ instance }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create WAHA instance';
    log.error('Failed to create WAHA instance', error);
    // Slug/name collisions surface as mongo duplicate-key errors; map them to
    // 409 with a generic message so raw driver internals never reach clients.
    if (/duplicate key|E11000/i.test(message)) {
      return NextResponse.json(
        { error: 'A WAHA instance with that name already exists' },
        { status: 409 }
      );
    }
    // Generic 500 message: raw driver/internal error text never reaches clients.
    return NextResponse.json({ error: 'Failed to create WAHA instance' }, { status: 500 });
  }
}
