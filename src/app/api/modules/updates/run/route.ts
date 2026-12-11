import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { normalizeUpdateRunId } from '@/lib/updates/run-id';
import { systemUpdateService } from '@/lib/updates/system-service';

import { getSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

const log = createLogger('api:updates:run');
type UpdateRunType = 'servermon' | 'packages' | 'agent';

// GET — list runs or get details for a specific run
export async function GET(request: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const rawRunId = searchParams.get('runId');

    if (rawRunId) {
      const runId = normalizeUpdateRunId(rawRunId, { allowPrefix: true });
      if (!runId) {
        return NextResponse.json({ error: 'Run not found' }, { status: 404 });
      }
      const details = await systemUpdateService.getUpdateRunDetails(runId);
      if (!details) {
        return NextResponse.json({ error: 'Run not found' }, { status: 404 });
      }
      return NextResponse.json(details);
    }

    const runs = await systemUpdateService.listUpdateRuns();
    return NextResponse.json({ runs });
  } catch (error) {
    log.error('Failed to fetch update runs', error);
    return NextResponse.json({ error: 'Failed to fetch update runs' }, { status: 500 });
  }
}

// POST — trigger an update
// Body: { type: "packages" | "agent" | "servermon" }
export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let type: UpdateRunType = 'servermon';
    try {
      const body = await request.json();
      if (body?.type === 'packages') type = 'packages';
      if (body?.type === 'agent') type = 'agent';
    } catch {
      // no body — default to servermon
    }

    log.info(`Manual ${type} update triggered via API`);
    const result = await (type === 'packages'
      ? systemUpdateService.triggerSystemPackageUpdate()
      : type === 'agent'
        ? systemUpdateService.triggerAgentUpdate()
        : systemUpdateService.triggerUpdate());

    if (result.success) {
      return NextResponse.json({
        success: true,
        message: result.message,
        pid: result.pid,
        runId: result.runId,
      });
    }

    const status =
      'status' in result && result.status === 'busy'
        ? 409
        : 'status' in result && result.status === 'unsupported'
          ? 409
          : 'status' in result && result.status === 'uncertain'
            ? 503
            : 500;

    return NextResponse.json(
      {
        success: false,
        error: result.message,
        ...('status' in result ? { status: result.status } : {}),
        ...('runId' in result && result.runId ? { runId: result.runId } : {}),
      },
      { status }
    );
  } catch (error) {
    log.error('Failed to trigger update', error);
    return NextResponse.json(
      {
        error: 'Internal server error while triggering update',
      },
      { status: 500 }
    );
  }
}
