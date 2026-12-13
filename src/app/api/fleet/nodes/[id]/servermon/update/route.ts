import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { ZodError } from 'zod';
import { createLogger } from '@/lib/logger';
import connectDB from '@/lib/db';
import Node from '@/models/Node';
import FleetLogEvent from '@/models/FleetLogEvent';
import { getSession } from '@/lib/session';
import { enforceRbac } from '@/lib/fleet/rbac';
import { recordAudit } from '@/lib/fleet/audit';
import { ServerMonUpdateRequestZ } from '@/lib/fleet/servermonInstall';

export const dynamic = 'force-dynamic';

const log = createLogger('api:fleet:nodes:servermon:update');

interface SessionUser {
  user: { id?: string; username: string; role: string };
}

function hasPendingLifecycleCommand(node: {
  pendingCommands?: Array<{ command?: string }>;
}): boolean {
  return (node.pendingCommands ?? []).some(
    (command) => command.command === 'install-servermon' || command.command === 'update-servermon'
  );
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = (await getSession()) as SessionUser | null;
    const rbacResp = enforceRbac(session?.user, 'can_install_servermon');
    if (rbacResp) return rbacResp;
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    const { id } = await params;
    const rawBody = await req.json().catch(() => ({}));
    const parsed = ServerMonUpdateRequestZ.parse(rawBody ?? {});

    const node = await Node.findById(id);
    if (!node) {
      return NextResponse.json({ error: 'Node not found' }, { status: 404 });
    }
    if (node.tunnelStatus !== 'connected') {
      return NextResponse.json({ error: 'Agent must be connected before update' }, { status: 409 });
    }
    if (node.servermon?.installed !== true) {
      return NextResponse.json(
        { error: 'ServerMon is not installed on this node' },
        { status: 409 }
      );
    }
    if (hasPendingLifecycleCommand(node)) {
      return NextResponse.json(
        { error: 'A ServerMon install or update is already queued' },
        { status: 409 }
      );
    }

    const commandId = crypto.randomBytes(8).toString('hex');
    const commandArgs = {
      installMode: parsed.installMode,
      versionTarget: parsed.installMode === 'release' ? parsed.versionTarget : undefined,
      releaseBaseUrl: parsed.installMode === 'release' ? parsed.releaseBaseUrl : undefined,
      sourceRef: parsed.installMode === 'source' ? parsed.sourceRef : undefined,
    };

    const queueResult = await Node.updateOne(
      { _id: id },
      {
        $push: {
          pendingCommands: {
            id: commandId,
            command: 'update-servermon',
            args: commandArgs,
            issuedAt: new Date(),
          },
        },
      }
    );
    if (queueResult.matchedCount === 0) {
      return NextResponse.json(
        { error: 'Node was removed before the update could be queued' },
        { status: 404 }
      );
    }

    await FleetLogEvent.create({
      nodeId: id,
      service: 'servermon',
      level: 'info',
      eventType: 'servermon.update_queued',
      message: `ServerMon update queued for ${node.name}`,
      metadata: { commandId, args: commandArgs },
    }).catch((error) => log.warn('Failed to record update event', error));

    await recordAudit(FleetLogEvent, {
      action: 'servermon.update_queued',
      actorUserId: session.user.username,
      nodeId: id,
      service: 'servermon',
      message: `ServerMon update queued for ${node.name}`,
      metadata: {
        commandId,
        ...commandArgs,
      },
    }).catch((error) => log.warn('Failed to record update audit', error));

    return NextResponse.json({ ok: true, queued: true, commandId }, { status: 202 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json({ error: 'Invalid input', details: error.issues }, { status: 400 });
    }
    log.error('Failed to queue ServerMon update', error);
    return NextResponse.json({ error: 'Failed to queue ServerMon update' }, { status: 500 });
  }
}
