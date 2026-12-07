import { z } from 'zod';
import { getSession } from '@/lib/session';
import connectDB from '@/lib/db';
import { createLogger } from '@/lib/logger';
import User from '@/models/User';
import { CliError } from '@/lib/cli/contract';
import { readCliRequestBody } from '@/lib/cli/http';
import { changeCliTokenInput, createCliTokenInput } from '@/lib/cli/token-settings';
import {
  changeManagedCliToken,
  createManagedCliToken,
  environmentCliTokenStatus,
  listManagedCliTokens,
} from '@/lib/cli/token-store';

export const dynamic = 'force-dynamic';
const log = createLogger('api:settings:cli-tokens');
const adminSchema = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/i), role: z.literal('admin') });

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
}

async function authorized(request: Request, operation: () => Promise<Response>) {
  try {
    if (request.headers.has('authorization'))
      return json({ error: 'Sign in through the browser.' }, 401);
    const session = await getSession().catch(() => null);
    if (!session) return json({ error: 'Sign in through the browser.' }, 401);
    const admin = adminSchema.safeParse(session.user);
    if (!admin.success) return json({ error: 'Administrator access is required.' }, 403);
    const site = request.headers.get('sec-fetch-site');
    if (site === 'same-site' || site === 'cross-site') {
      return json({ error: 'Open Settings on this ServerMon instance.' }, 403);
    }
    await connectDB();
    const active = await User.exists({ _id: admin.data.id, isActive: true, role: 'admin' }).read(
      'primary'
    );
    if (!active) return json({ error: 'An active administrator is required.' }, 403);
    return await operation();
  } catch (error) {
    if (error instanceof CliError) return json({ error: error.message }, error.status);
    if (error instanceof z.ZodError)
      return json({ error: error.issues[0]?.message ?? 'Invalid input.' }, 400);
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
      return json({ error: 'This token name is already in use.' }, 409);
    }
    log.error('CLI token management request failed', { method: request.method });
    return json({ error: 'Could not manage CLI tokens.' }, 500);
  }
}

export function GET(request: Request) {
  return authorized(request, async () =>
    json({
      tokens: await listManagedCliTokens(),
      environmentToken: environmentCliTokenStatus(),
    })
  );
}

export function POST(request: Request) {
  return authorized(request, async () => {
    const input = createCliTokenInput.parse(await readCliRequestBody(request));
    return json(await createManagedCliToken(input), 201);
  });
}

export function PATCH(request: Request) {
  return authorized(request, async () => {
    const input = changeCliTokenInput.parse(await readCliRequestBody(request));
    const result = await changeManagedCliToken(input);
    return result
      ? json(result)
      : json({ error: 'This token changed. Reload the list and try again.' }, 409);
  });
}
