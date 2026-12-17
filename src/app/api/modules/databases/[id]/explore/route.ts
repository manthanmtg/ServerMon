import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireDatabaseAccess } from '@/lib/databases/access';
import { databaseActor } from '@/lib/databases/auth';
import { issueGrant, revokeGrants, validateExplorerStart } from '@/lib/databases/explorerOrigin';
import { DatabaseFault } from '@/lib/databases/runtime';
import { startManagedDatabaseExplorer, stopManagedDatabaseExplorer } from '@/lib/databases/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:databases:explore');

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await databaseActor(request);
    requireDatabaseAccess(actor, 'explore');

    const { id } = await params;
    const origins = validateExplorerStart(request, id);
    const explorer = await startManagedDatabaseExplorer(id, actor);
    if (explorer.status !== 'running')
      throw new DatabaseFault('Database explorer failed to start', 503);
    const grant = issueGrant(id, actor, explorer.startedAt, origins.suffix);
    return NextResponse.json(
      { explorer: { ...explorer, proxyPath: undefined, logs: [] }, grant },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error: unknown) {
    if (error instanceof DatabaseFault)
      return NextResponse.json({ error: error.message }, { status: error.status });
    const message = 'Failed to start database explorer';
    log.error('Failed to start database explorer', { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await databaseActor(request);
    requireDatabaseAccess(actor, 'explore');

    const { id } = await params;
    const explorer = await stopManagedDatabaseExplorer(id, actor);
    revokeGrants(id);
    return NextResponse.json({ explorer });
  } catch (error: unknown) {
    if (error instanceof DatabaseFault)
      return NextResponse.json({ error: error.message }, { status: error.status });
    const message = 'Failed to stop database explorer';
    log.error('Failed to stop database explorer', { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
