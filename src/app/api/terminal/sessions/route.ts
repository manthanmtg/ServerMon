import { NextResponse } from 'next/server';
import { z } from 'zod';
import connectDB from '@/lib/db';
import TerminalSession from '@/models/TerminalSession';
import TerminalSettings from '@/models/TerminalSettings';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';
import TerminalHistory from '@/models/TerminalHistory';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';
const log = createLogger('api:terminal:sessions');

const sessionSchema = z.object({
  user: z
    .object({
      username: z.string().min(1).optional(),
    })
    .optional(),
});

const createSessionSchema = z.object({
  label: z.string().trim().optional(),
});

const updateSessionSchema = z.object({
  sessionId: z.string({ error: 'sessionId required' }).min(1, 'sessionId required'),
  label: z.string().optional(),
  lastActiveAt: z
    .union([z.string(), z.number()])
    .refine((value) => !Number.isNaN(new Date(value).getTime()), 'Invalid lastActiveAt')
    .optional(),
});

interface TerminalSessionUpdate {
  label?: string;
  lastActiveAt?: Date;
}

export async function GET() {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    const sessions = await TerminalSession.find().sort({ order: 1, createdAt: 1 }).lean();
    return NextResponse.json({ sessions });
  } catch (error) {
    log.error('Failed to fetch sessions', error);
    return NextResponse.json({ error: 'Failed to fetch sessions' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const sessionPayload = await getSession();
    if (!sessionPayload) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    // User check not needed here as history is created in server.ts
    // but we'll keep getSession call to ensure authorized

    const settings = await TerminalSettings.findById('terminal-settings').lean();
    const maxSessions = settings?.maxSessions ?? 8;
    const count = await TerminalSession.countDocuments();
    if (count >= maxSessions) {
      return NextResponse.json(
        { error: `Maximum ${maxSessions} sessions allowed` },
        { status: 400 }
      );
    }

    const rawBody: unknown = await request.json().catch(() => ({}));
    const parsedBody = createSessionSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: parsedBody.error.issues[0]?.message ?? 'Invalid request body' },
        { status: 400 }
      );
    }

    const label = parsedBody.data.label || `Terminal ${count + 1}`;
    const sessionId = crypto.randomUUID();

    const session = await TerminalSession.create({
      sessionId,
      label,
      order: count,
    });

    return NextResponse.json({ session }, { status: 201 });
  } catch (error) {
    log.error('Failed to create session', error);
    return NextResponse.json({ error: 'Failed to create session' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const sessionPayload = await getSession();
    if (!sessionPayload) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const parsedBody = updateSessionSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: parsedBody.error.issues[0]?.message ?? 'Invalid request body' },
        { status: 400 }
      );
    }

    const { sessionId, label, lastActiveAt } = parsedBody.data;
    const update: TerminalSessionUpdate = {};
    if (label !== undefined) update.label = label;
    if (lastActiveAt !== undefined) update.lastActiveAt = new Date(lastActiveAt);

    const session = await TerminalSession.findOneAndUpdate(
      { sessionId },
      { $set: update },
      { new: true }
    ).lean();

    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    return NextResponse.json({ session });
  } catch (error) {
    log.error('Failed to update session', error);
    return NextResponse.json({ error: 'Failed to update session' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const sessionPayload = await getSession();
    if (!sessionPayload) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    const parsedSession = sessionSchema.safeParse(sessionPayload);
    const username = parsedSession.success
      ? parsedSession.data.user?.username || 'unknown'
      : 'unknown';

    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get('sessionId');
    const resetAll = searchParams.get('resetAll');

    if (resetAll === 'true') {
      await TerminalSession.deleteMany({});
      const session = await TerminalSession.create({
        sessionId: crypto.randomUUID(),
        label: 'Terminal 1',
        order: 0,
      });
      return NextResponse.json({ sessions: [session] });
    }

    if (!sessionId) {
      return NextResponse.json({ error: 'sessionId required' }, { status: 400 });
    }

    await TerminalSession.deleteOne({ sessionId });

    // Update history
    const history = await TerminalHistory.findOne({
      sessionId,
      closedAt: { $exists: false },
    });
    if (history) {
      history.closedAt = new Date();
      history.closedBy = `user:${username}`;
      await history.save();
    }

    const remaining = await TerminalSession.countDocuments();
    if (remaining === 0) {
      const session = await TerminalSession.create({
        sessionId: crypto.randomUUID(),
        label: 'Terminal 1',
        order: 0,
      });
      return NextResponse.json({ sessions: [session], wasLast: true });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    log.error('Failed to delete session', error);
    return NextResponse.json({ error: 'Failed to delete session' }, { status: 500 });
  }
}
