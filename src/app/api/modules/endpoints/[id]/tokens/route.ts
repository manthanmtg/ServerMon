import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import connectDB from '@/lib/db';
import { getSession } from '@/lib/session';
import { generateToken, listTokens } from '@/lib/endpoints/token-service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:endpoints:tokens');

const CreateTokenSchema = z.object({
  name: z
    .string({ error: 'Token name is required' })
    .trim()
    .min(1, 'Token name is required')
    .max(100, 'Token name must be 100 characters or fewer'),
  expiresAt: z
    .union([z.string().trim(), z.null()])
    .optional()
    .refine(
      (val) => val === undefined || val === null || val === '' || Number.isFinite(Date.parse(val)),
      { message: 'Invalid expiration date' }
    ),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    const { id } = await params;

    const tokens = await listTokens(id);
    return NextResponse.json({ tokens });
  } catch (error) {
    log.error('Failed to list tokens', error);
    return NextResponse.json({ error: 'Failed to list tokens' }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const parsed = CreateTokenSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Validation failed' },
        { status: 400 }
      );
    }

    await connectDB();
    const { id } = await params;

    const { name, expiresAt: rawExpiresAt } = parsed.data;
    const expiresAt = rawExpiresAt ? new Date(rawExpiresAt) : undefined;
    const { rawToken, prefix } = await generateToken(id, name, expiresAt);

    log.info('Token created for endpoint', { endpointId: id, name });

    return NextResponse.json({ token: rawToken, prefix, name }, { status: 201 });
  } catch (error) {
    log.error('Failed to generate token', error);
    return NextResponse.json({ error: 'Failed to generate token' }, { status: 500 });
  }
}
