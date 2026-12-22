import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { certificatesService, isValidCertificateName } from '@/lib/certificates/service';
import { getSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

const log = createLogger('api:certificates:renew');

const renewSchema = z.object({
  domain: z
    .string({ error: 'domain is required' })
    .min(1, 'domain is required')
    .refine(isValidCertificateName, { message: 'Invalid certificate name' }),
});

export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const parsed = renewSchema.safeParse(body);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'domain is required';
      return NextResponse.json({ error: message }, { status: 400 });
    }

    const result = await certificatesService.renewCertificate(parsed.data.domain);
    return NextResponse.json(result);
  } catch (error) {
    log.error('Failed to renew certificate', error);
    return NextResponse.json({ error: 'Failed to renew certificate' }, { status: 500 });
  }
}
