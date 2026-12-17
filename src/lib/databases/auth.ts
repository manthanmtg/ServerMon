import { requireDatabaseAccess } from './access';
import { getSession } from '@/lib/session';
import connectDB from '@/lib/db';
import User from '@/models/User';
import { z } from 'zod';
import { requireState } from './runtime';

export interface DatabasePrincipal {
  id: string;
  auth_time?: number;
}

export async function databaseActor(
  request: Request,
  recent = false,
  principal?: DatabasePrincipal
) {
  const session = principal
    ? { user: principal, auth_time: principal.auth_time }
    : await getSession().catch(() => null);
  const identity = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/) }).safeParse(session?.user);
  requireState(identity.success, 'Sign in required', 401);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const site = request.headers.get('sec-fetch-site');
    requireState(
      !site || site === 'same-origin' || site === 'none',
      'Cross-origin request refused',
      403
    );
    const origin = request.headers.get('origin');
    if (origin)
      requireState(
        new URL(origin).host === (request.headers.get('host') || new URL(request.url).host),
        'Invalid origin',
        403
      );
  }
  await connectDB();
  const user = await User.findOne({ _id: identity.data.id, isActive: true, role: 'admin' })
    .select('_id')
    .lean();
  requireState(user, 'Active administrator required', 403);
  requireDatabaseAccess(identity.data.id, 'view');
  if (recent)
    requireState(
      typeof session?.auth_time === 'number' &&
        session.auth_time * 1000 <= Date.now() &&
        Date.now() - session.auth_time * 1000 < 900000,
      'Sign in again before changing sensitive settings',
      403
    );
  return identity.data.id;
}
