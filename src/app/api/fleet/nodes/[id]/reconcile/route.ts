import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import connectDB from '@/lib/db';
import Node from '@/models/Node';
import DiagnosticRun from '@/models/DiagnosticRun';
import {
  runPostRebootReconcile,
  type ReconcileGap,
  type ReconcileInput,
} from '@/lib/fleet/reconcile';
import { getSession } from '@/lib/session';
import { enforceRbac, type FleetSessionUser } from '@/lib/fleet/rbac';
import type { DiagnosticStepResult, StepStatus } from '@/lib/fleet/diagnostics';

export const dynamic = 'force-dynamic';

const log = createLogger('api:fleet:nodes:reconcile');

interface SessionUser {
  user: FleetSessionUser;
}

function severityToStatus(severity: ReconcileGap['severity']): StepStatus {
  if (severity === 'error') return 'fail';
  if (severity === 'warn') return 'unknown';
  return 'pass';
}

function gapToStep(gap: ReconcileGap): DiagnosticStepResult {
  return {
    step: gap.id,
    status: severityToStatus(gap.severity),
    evidence: gap.detail,
    likelyCause: gap.label,
    durationMs: 0,
  };
}

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = (await getSession()) as SessionUser | null;
    const rbacResp = enforceRbac(session?.user, 'can_mutate_node_config');
    if (rbacResp) return rbacResp;
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    const { id } = await params;

    const node = await Node.findById(id);
    if (!node) {
      return NextResponse.json({ error: 'Node not found' }, { status: 404 });
    }

    const startedAt = new Date();
    const nodeObj: ReconcileInput['node'] =
      typeof node.toObject === 'function' ? node.toObject() : node;
    const report = runPostRebootReconcile({
      node: nodeObj,
      now: startedAt,
    });
    const finishedAt = new Date();

    const steps = report.gaps.map(gapToStep);
    const failCount = steps.filter((s) => s.status === 'fail').length;
    const passCount = steps.filter((s) => s.status === 'pass').length;
    const summary =
      steps.length === 0 || failCount === 0 ? 'pass' : passCount === 0 ? 'fail' : 'partial';

    const run = await DiagnosticRun.create({
      kind: 'client',
      targetId: id,
      steps,
      summary,
      startedAt,
      finishedAt,
      initiatedBy: session.user.username,
    });

    const runObj = typeof run.toObject === 'function' ? run.toObject() : run;
    const diagnosticRunId = runObj._id?.toString();

    return NextResponse.json({ report, diagnosticRunId });
  } catch (error) {
    log.error('Failed to run reconcile', error);
    return NextResponse.json({ error: 'Failed to run reconcile' }, { status: 500 });
  }
}
