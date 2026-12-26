import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import connectDB from '@/lib/db';
import User from '@/models/User';
import { createLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
const logger = createLogger('api:auth:passkey:delete');

const DeletePasskeySchema = z.object({
  credentialID: z.string().min(1),
});

export async function DELETE(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const parsed = DeletePasskeySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Credential ID required' }, { status: 400 });
    }

    const { credentialID } = parsed.data;

    await connectDB();
    const userId = (session.user as { id: string }).id;
    const user = await User.findById(userId);

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    user.passkeys = user.passkeys.filter((pk) => pk.credentialID !== credentialID);
    await user.save();

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    logger.error('Failed to delete passkey', error);
    return NextResponse.json({ error: 'Failed to delete passkey' }, { status: 500 });
  }
}
