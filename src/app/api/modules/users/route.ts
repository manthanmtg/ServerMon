import { NextResponse } from 'next/server';
import { usersService } from '@/lib/users/service';
import {
  CreateUserBodySchema,
  DeleteUserQuerySchema,
  UpdateUserBodySchema,
  UsersQuerySchema,
} from '@/lib/users/validation';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';

const log = createLogger('api:users');

export const dynamic = 'force-dynamic';
export const revalidate = 0;

async function requireAdminSession(): Promise<boolean> {
  const session = await getSession();
  const user = session?.user as { role?: unknown } | undefined;
  return user?.role === 'admin';
}

async function parseJsonBody(
  request: Request
): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    return { ok: true, data: await request.json() };
  } catch {
    return { ok: false };
  }
}

export async function GET(request: Request) {
  try {
    if (!(await requireAdminSession())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const parsed = UsersQuerySchema.safeParse({
      type: searchParams.get('type') ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid user type' }, { status: 400 });
    }

    if (parsed.data.type === 'web') {
      const users = await usersService.listWebUsers();
      return NextResponse.json(users);
    }

    const users = await usersService.listOSUsers();
    return NextResponse.json(users);
  } catch (err: unknown) {
    log.error('Failed to fetch users', err);
    return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    if (!(await requireAdminSession())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const bodyResult = await parseJsonBody(request);
    if (!bodyResult.ok) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const parsed = CreateUserBodySchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid user creation parameters',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    await usersService.createOSUser(parsed.data.username, parsed.data.shell);
    return NextResponse.json({ message: 'OS user created successfully' });
  } catch (err: unknown) {
    log.error('Failed to create user', err);
    return NextResponse.json({ error: 'Failed to create user' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    if (!(await requireAdminSession())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const bodyResult = await parseJsonBody(request);
    if (!bodyResult.ok) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const parsed = UpdateUserBodySchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid update parameters', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    if (parsed.data.type === 'web') {
      await usersService.updateWebUserRole(parsed.data.id, parsed.data.role);
      return NextResponse.json({ message: 'Web user role updated' });
    }

    await usersService.toggleSudo(parsed.data.username, parsed.data.sudo);
    return NextResponse.json({ message: 'OS user sudo privileges updated' });
  } catch (err: unknown) {
    log.error('Failed to update user', err);
    return NextResponse.json({ error: 'Failed to update user' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    if (!(await requireAdminSession())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const parsed = DeleteUserQuerySchema.safeParse({
      type: searchParams.get('type') ?? undefined,
      id: searchParams.get('id') ?? undefined,
      username: searchParams.get('username') ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid deletion parameters', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    if (parsed.data.type === 'web') {
      await usersService.deleteWebUser(parsed.data.id);
      return NextResponse.json({ message: 'Web user deleted' });
    }

    await usersService.deleteOSUser(parsed.data.username);
    return NextResponse.json({ message: 'OS user deleted' });
  } catch (err: unknown) {
    log.error('Failed to delete user', err);
    return NextResponse.json({ error: 'Failed to delete user' }, { status: 500 });
  }
}
