import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';
import { createJob } from '@/modules/self-service/engine/job-manager';
import type { InstallRequest } from '@/modules/self-service/types';

export const dynamic = 'force-dynamic';

const log = createLogger('api:self-service:install');

const InstallConfigValueSchema = z.union([z.string(), z.number().finite(), z.boolean()]);

const InstallRequestSchema = z.object({
  templateId: z.string().min(1),
  methodId: z.string().min(1),
  config: z.record(z.string(), InstallConfigValueSchema),
});

function isAdminSession(session: unknown): boolean {
  if (!session || typeof session !== 'object' || !('user' in session)) {
    return false;
  }
  const { user } = session;
  return Boolean(user && typeof user === 'object' && 'role' in user && user.role === 'admin');
}

function hasMissingRequiredFields(rawBody: unknown): boolean {
  if (typeof rawBody !== 'object' || rawBody === null || Array.isArray(rawBody)) {
    return true;
  }
  const hasTemplateId = 'templateId' in rawBody && Boolean(rawBody.templateId);
  const hasMethodId = 'methodId' in rawBody && Boolean(rawBody.methodId);
  const hasConfig = 'config' in rawBody && Boolean(rawBody.config);
  return !hasTemplateId || !hasMethodId || !hasConfig;
}

async function requireAdmin(): Promise<boolean> {
  return isAdminSession(await getSession());
}

export async function POST(request: NextRequest) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rawBody: unknown = await request.json();
    const parsed = InstallRequestSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: hasMissingRequiredFields(rawBody)
            ? 'Missing required fields: templateId, methodId, config'
            : 'Invalid install request payload',
        },
        { status: 400 }
      );
    }

    const installRequest: InstallRequest = parsed.data;

    const result = createJob(installRequest);

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    log.info(`Install job created: ${result.id} for ${result.templateName} (${result.methodId})`);

    return NextResponse.json({ job: result }, { status: 201 });
  } catch (error) {
    log.error('Failed to create install job', error);
    return NextResponse.json({ error: 'Failed to create install job' }, { status: 500 });
  }
}
