import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireDatabaseAccess } from '@/lib/databases/access';
import { databaseActor } from '@/lib/databases/auth';
import { connectedNodes, remoteDatabase } from '@/lib/databases/gateway';
import { authorizeNode } from '@/lib/databases/management';
import { executePreview, previewId } from '@/lib/databases/preview';
import { DatabaseFault, requireState } from '@/lib/databases/runtime';
import { createLogger } from '@/lib/logger';
import { previewRequest, previewResponse } from '@/modules/databases/preview';

const log = createLogger('api:databases:preview');
const headers = { 'Cache-Control': 'private, no-store' };
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await databaseActor(request);
    requireDatabaseAccess(actor, 'explore');
    const id = previewId.safeParse((await params).id);
    const targets = new URL(request.url).searchParams.getAll('nodeId');
    const node = z.union([previewId, z.literal('hub')]).safeParse(targets[0]);
    const input = previewRequest.safeParse(await request.json().catch(() => null));
    requireState(
      id.success && node.success && targets.length === 1 && input.success,
      'Invalid Explorer request',
      400
    );
    const nodeId = node.data;
    const command = { actor, id: id.data, request: input.data };
    if (nodeId !== 'hub')
      requireState(
        connectedNodes().includes(nodeId) && (await authorizeNode(nodeId)),
        'Fleet node offline or unavailable',
        503
      );
    log.info('Database preview requested', {
      nodeId,
      actor,
      id: id.data,
      kind: input.data.table ? 'rows' : 'catalog',
    });
    const raw =
      nodeId === 'hub'
        ? await executePreview(command, 'local')
        : await remoteDatabase(nodeId, { preview: command });
    const result = previewResponse.safeParse(raw);
    requireState(result.success, 'Invalid Explorer response', 502);
    return NextResponse.json(result.data, { headers });
  } catch (error) {
    const fault =
      error instanceof DatabaseFault
        ? error
        : new DatabaseFault(
            'Preview unavailable. Check the host version, database state and table format.',
            503
          );
    return NextResponse.json({ error: fault.message }, { status: fault.status, headers });
  }
}
