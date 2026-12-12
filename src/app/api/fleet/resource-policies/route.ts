import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { createLogger } from '@/lib/logger';
import connectDB from '@/lib/db';
import ResourcePolicy, { ResourcePolicyZodSchema } from '@/models/ResourcePolicy';
import FleetLogEvent from '@/models/FleetLogEvent';
import { recordAudit } from '@/lib/fleet/audit';
import { getSession } from '@/lib/session';
import { enforceRbac } from '@/lib/fleet/rbac';

export const dynamic = 'force-dynamic';

const log = createLogger('api:fleet:resource-policies');

interface SessionUser {
  user: { id?: string; username: string; role: string };
}

export async function GET() {
  try {
    const session = (await getSession()) as SessionUser | null;
    const rbacResp = enforceRbac(session?.user, 'can_view_fleet');
    if (rbacResp) return rbacResp;
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();

    const policies = await ResourcePolicy.find({}).sort({ updatedAt: -1 }).lean();

    return NextResponse.json({ policies });
  } catch (error) {
    log.error('Failed to fetch resource policies', error);
    return NextResponse.json({ error: 'Failed to fetch resource policies' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = (await getSession()) as SessionUser | null;
    const rbacResp = enforceRbac(session?.user, 'can_manage_policies');
    if (rbacResp) return rbacResp;
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();

    const body = await req.json();
    const parsed = ResourcePolicyZodSchema.parse(body);

    const created = await ResourcePolicy.create(parsed);

    await recordAudit(FleetLogEvent, {
      action: 'resource_policy.create',
      actorUserId: session.user.username,
      metadata: {
        policyId: String(created._id),
        scope: parsed.scope,
        scopeId: parsed.scopeId,
      },
    });

    return NextResponse.json({ policy: created.toObject() }, { status: 201 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json({ error: 'Invalid input', details: error.issues }, { status: 400 });
    }
    log.error('Failed to create resource policy', error);
    return NextResponse.json({ error: 'Failed to create resource policy' }, { status: 500 });
  }
}
