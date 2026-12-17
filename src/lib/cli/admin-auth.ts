import { z } from 'zod';
import connectDB from '@/lib/db';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';
import User from '@/models/User';
import { CliError } from './contract';

const log = createLogger('api:settings:cli-admin');
const adminSchema = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/i), role: z.literal('admin') });

export function noStoreJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
}

/**
 * Authorize an active administrator using a live browser cookie session.
 * Rejects bearer tokens and cross-site browser requests.
 */
export async function authorizedAdminBrowser(
  request: Request,
  operation: (principal: import('../databases/auth').DatabasePrincipal) => Promise<Response>,
  errorMessage = 'Could not complete CLI management request.'
) {
  try {
    if (request.headers.has('authorization')) {
      return noStoreJson({ error: 'Sign in through the browser.' }, 401);
    }
    const session = await getSession().catch(() => null);
    if (!session) return noStoreJson({ error: 'Sign in through the browser.' }, 401);
    const admin = adminSchema.safeParse(session.user);
    if (!admin.success) return noStoreJson({ error: 'Administrator access is required.' }, 403);
    const site = request.headers.get('sec-fetch-site');
    if (site === 'same-site' || site === 'cross-site') {
      return noStoreJson({ error: 'Open Settings on this ServerMon instance.' }, 403);
    }
    await connectDB();
    const active = await User.exists({ _id: admin.data.id, isActive: true, role: 'admin' }).read(
      'primary'
    );
    if (!active) return noStoreJson({ error: 'An active administrator is required.' }, 403);
    return await operation({
      id: admin.data.id,
      auth_time: typeof session.auth_time === 'number' ? session.auth_time : undefined,
    });
  } catch (error) {
    if (error instanceof CliError) return noStoreJson({ error: error.message }, error.status);
    if (error instanceof z.ZodError) {
      return noStoreJson({ error: error.issues[0]?.message ?? 'Invalid input.' }, 400);
    }
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
      return noStoreJson({ error: 'This token name is already in use.' }, 409);
    }
    log.error('CLI admin management request failed', { method: request.method });
    return noStoreJson({ error: errorMessage }, 500);
  }
}
