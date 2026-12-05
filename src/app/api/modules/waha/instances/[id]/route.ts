import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../route';
import { WahaUpdateSchema, deleteWahaInstance, updateWahaInstance } from '@/lib/waha/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:instance');

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const body = await request.json();
    const parsed = WahaUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const instance = await updateWahaInstance(id, parsed.data);
    return NextResponse.json({ instance });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update WAHA instance';
    log.error('Failed to update WAHA instance', error);
    const status = message.includes('not found') ? 404 : 500;
    // Generic 500 message: raw driver/internal error text never reaches clients.
    return NextResponse.json(
      { error: status === 500 ? 'Failed to update WAHA instance' : message },
      { status }
    );
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const result = await deleteWahaInstance(id);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to delete WAHA instance';
    log.error('Failed to delete WAHA instance', error);
    // 409 for a failed container removal: the row/data were NOT deleted, so the
    // message is actionable for the admin rather than an internal error.
    const status = message.includes('not found')
      ? 404
      : message.includes('Container removal failed')
        ? 409
        : 500;
    // Generic 500 message: raw driver/internal error text never reaches clients.
    return NextResponse.json(
      { error: status === 500 ? 'Failed to delete WAHA instance' : message },
      { status }
    );
  }
}
