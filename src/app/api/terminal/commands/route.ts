import { NextResponse } from 'next/server';
import { z } from 'zod';
import connectDB from '@/lib/db';
import SavedCommand from '@/models/SavedCommand';
import { getSession } from '@/lib/session';
import { createLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';
const log = createLogger('api:terminal:commands');

const createCommandSchema = z.object({
  name: z
    .string({ error: 'Name and command are required' })
    .trim()
    .min(1, 'Name and command are required')
    .transform((value) => value.slice(0, 100)),
  command: z
    .string({ error: 'Name and command are required' })
    .trim()
    .min(1, 'Name and command are required')
    .transform((value) => value.slice(0, 2000)),
  description: z
    .string({ error: 'Description must be a string' })
    .optional()
    .transform((value) => (value ?? '').trim().slice(0, 500)),
  category: z
    .string({ error: 'Category must be a string' })
    .optional()
    .transform((value) => (value?.trim() || 'General').slice(0, 50)),
});

const updateCommandSchema = z.object({
  id: z.string({ error: 'Command ID is required' }).trim().min(1, 'Command ID is required'),
  ...createCommandSchema.shape,
});

export async function GET() {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    const commands = await SavedCommand.find().sort({ category: 1, name: 1 }).lean();
    return NextResponse.json({ commands });
  } catch (error) {
    log.error('Failed to fetch saved commands', error);
    return NextResponse.json({ error: 'Failed to fetch saved commands' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = (await getSession()) as {
      user?: { username?: string; role?: string };
    } | null;
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const parsed = createCommandSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid request body' },
        { status: 400 }
      );
    }

    await connectDB();
    const { name, command, description, category } = parsed.data;

    const saved = await SavedCommand.create({
      name,
      command,
      description,
      category,
      createdBy: session.user.username || 'unknown',
    });

    return NextResponse.json({ command: saved.toObject() }, { status: 201 });
  } catch (error) {
    log.error('Failed to create saved command', error);
    return NextResponse.json({ error: 'Failed to create saved command' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const session = (await getSession()) as {
      user?: { username?: string; role?: string };
    } | null;
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const parsed = updateCommandSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid request body' },
        { status: 400 }
      );
    }

    await connectDB();
    const { id, name, command, description, category } = parsed.data;

    const updated = await SavedCommand.findByIdAndUpdate(
      id,
      {
        $set: {
          name,
          command,
          description,
          category,
        },
      },
      { new: true }
    ).lean();

    if (!updated) {
      return NextResponse.json({ error: 'Command not found' }, { status: 404 });
    }

    return NextResponse.json({ command: updated });
  } catch (error) {
    log.error('Failed to update saved command', error);
    return NextResponse.json({ error: 'Failed to update saved command' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id')?.trim();

    if (!id) {
      return NextResponse.json({ error: 'Command ID is required' }, { status: 400 });
    }

    await connectDB();
    const deleted = await SavedCommand.findByIdAndDelete(id);
    if (!deleted) {
      return NextResponse.json({ error: 'Command not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    log.error('Failed to delete saved command', error);
    return NextResponse.json({ error: 'Failed to delete saved command' }, { status: 500 });
  }
}
