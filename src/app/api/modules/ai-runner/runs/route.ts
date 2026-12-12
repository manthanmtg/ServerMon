import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { getAIRunnerService } from '@/lib/ai-runner/service';
import type { AIRunnerRunStatus, AIRunnerTrigger } from '@/modules/ai-runner/types';
import { requireSession, zodErrorResponse } from '../_shared';

export const dynamic = 'force-dynamic';

const log = createLogger('api:ai-runner:runs');

const RUN_STATUSES = [
  'queued',
  'running',
  'retrying',
  'skipped',
  'completed',
  'failed',
  'timeout',
  'killed',
] as const satisfies readonly AIRunnerRunStatus[];

const RUN_TRIGGERS = [
  'manual',
  'schedule',
  'autoflow',
] as const satisfies readonly AIRunnerTrigger[];

const optionalQueryString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional()
);

const optionalIntParam = (min: number) =>
  z.preprocess(
    (value) => (value === null || value === undefined || value === '' ? undefined : value),
    z.coerce.number().int().min(min).optional()
  );

const runsListQuerySchema = z.object({
  status: z.preprocess(
    (value) => (value === null || value === '' ? undefined : value),
    z.enum(RUN_STATUSES).optional()
  ),
  triggeredBy: z.preprocess(
    (value) => (value === null || value === '' ? undefined : value),
    z.enum(RUN_TRIGGERS).optional()
  ),
  agentProfileId: optionalQueryString,
  workingDirectory: optionalQueryString,
  search: optionalQueryString,
  limit: optionalIntParam(1),
  offset: optionalIntParam(0),
});

export async function GET(request: NextRequest) {
  const unauthorized = await requireSession();
  if (unauthorized) return unauthorized;

  try {
    const { searchParams } = new URL(request.url);
    const query = runsListQuerySchema.parse({
      status: searchParams.get('status') ?? undefined,
      triggeredBy: searchParams.get('triggeredBy') ?? undefined,
      agentProfileId: searchParams.get('agentProfileId') ?? undefined,
      workingDirectory: searchParams.get('workingDirectory') ?? undefined,
      search: searchParams.get('search') ?? undefined,
      limit: searchParams.get('limit') ?? undefined,
      offset: searchParams.get('offset') ?? undefined,
    });
    const result = await getAIRunnerService().listRuns(query);
    return NextResponse.json(result);
  } catch (error) {
    const zodResponse = zodErrorResponse(error);
    if (zodResponse) return zodResponse;
    log.error('Failed to list AI runner runs', error);
    return NextResponse.json({ error: 'Failed to list runs' }, { status: 500 });
  }
}
