import { after } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { createLogger } from '@/lib/logger';
import { configuration, entry } from '@/lib/orca/config';
import { authorize, ticket } from '@/lib/orca/access';
import { inspect, OrcaError, pairing, account, serviceLogs } from '@/lib/orca/runtime';
import { actions, execute, history, reserve } from '@/lib/orca/jobs';
import { counters } from '@/lib/orca/stats';

export const dynamic = 'force-dynamic';
const logger = createLogger('api:orca');
const command = z
  .object({
    action: z.enum([...actions, 'launch', 'pair', 'devices', 'revoke', 'updates', 'logs']),
    confirmed: z.boolean().optional(),
    device: z.string().uuid().optional(),
  })
  .strict();
const devices = z
  .array(
    z.object({
      deviceId: z.string().uuid(),
      scope: z.string().max(40),
      pairedAt: z.number(),
      lastSeenAt: z.number().nullable(),
    })
  )
  .max(200);
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error: string, status: number) => reply({ error }, status);
let windowStart = 0;
let count = 0;
async function route(req: Request) {
  const c = configuration();
  if (!c)
    return fail(
      'Orca is not configured. Check the feature flag, origins, owner and run-as account.',
      404
    );
  const audit = { actor: c.owner, target: 'local', action: 'status' };
  try {
    if (
      req.headers.get('host') !== new URL(c.app).host ||
      (req.method === 'POST' && req.headers.get('origin') !== c.app)
    )
      return fail('Use the approved ServerMon origin.', 403);
    const session = await getSession().catch(() => null);
    if (!session) return fail('Sign in to use Orca.', 401);
    const actor = await authorize(c, session);
    if (!actor)
      return fail(
        'Only the configured active administrator can use Orca. Sign in again if your session predates setup.',
        403
      );
    if (Date.now() - windowStart > 60000) {
      windowStart = Date.now();
      count = 0;
    }
    if (++count > 45) return fail('Too many requests. Retry in a minute.', 429);
    if (req.method === 'GET')
      return reply({ ...(await inspect(c)), ...counters, operations: await history() });
    if (
      !req.headers.get('content-type')?.startsWith('application/json') ||
      Number(req.headers.get('content-length') ?? Infinity) > 1024
    )
      return fail('Expected a small JSON request.', 400);
    const input = command.safeParse(await req.json().catch(() => null)).data;
    if (!input) return fail('Invalid command.', 400);
    const { action, confirmed, device } = input;
    audit.action = action;
    if (
      ['install', 'update', 'restart', 'stop', 'uninstall', 'pair', 'revoke'].includes(action) &&
      !confirmed
    )
      return fail('Confirmation required.', 400);
    if (action === 'logs') return reply({ lines: await serviceLogs(c) });
    if (action === 'updates') {
      const response = await fetch('https://api.github.com/repos/stablyai/orca/releases/latest', {
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
        cache: 'no-store',
      });
      if (!response.ok) throw new OrcaError('Release check failed.');
      return reply({
        latest: z
          .string()
          .regex(/^v\d+\.\d+\.\d+$/)
          .parse((await response.json()).tag_name),
      });
    }
    if (action === 'launch' || action === 'pair' || action === 'devices' || action === 'revoke') {
      if ((await inspect(c)).status !== 'ready')
        return fail('Orca is not ready. Check Diagnostics.', 503);
      if (action === 'devices' || action === 'revoke') {
        const a = await account(c);
        const list = devices.parse(
          JSON.parse(
            await a.run(a.executable, ['pair', 'devices', '--environment', 'local', '--json'])
          ).result.devices
        );
        if (action === 'devices') return reply({ devices: list });
        if (!device || !list.some((d) => d.deviceId === device))
          return fail('Unknown device.', 404);
        const result = JSON.parse(
          await a.run(a.executable, ['pair', 'revoke', device, '--environment', 'local', '--json'])
        );
        if (!result.ok) throw new OrcaError('Could not revoke device.');
        logger.info('Revoked device', { ...audit, device });
        return reply({ ok: true });
      }
      const fragment = action === 'pair' ? await pairing(c) : '';
      const code = await ticket(c, actor);
      logger.info('Workspace authorized', audit);
      return reply({ code, fragment, entry: c.client + entry });
    }
    if (c.mode !== 'managed') return fail('External service controls are disabled.', 403);
    const job = await reserve(c, action);
    if (!job) return fail('Another service operation is running.', 409);
    after(async () => {
      await execute(c, job).catch(() => logger.error('Operation interrupted', audit));
    });
    return reply({ id: job.id }, 202);
  } catch (e) {
    logger.warn('Orca request failed', audit);
    return fail(
      e instanceof OrcaError
        ? e.message
        : 'Orca unavailable. Check account, service and profile settings.',
      503
    );
  }
}
export { route as GET, route as POST };
