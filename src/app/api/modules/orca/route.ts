import { after } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { createLogger } from '@/lib/logger';
import { entry } from '@/lib/orca/config';
import { currentConfig, guidedConfig, hubLink, register, setupAllowed } from '@/lib/orca/setup';
import { hostOptions } from '@/lib/orca/host';
import { challenge, ensureGateway } from '@/lib/orca/connection';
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
const setupCommand = z
  .object({
    action: z.literal('setup'),
    confirmed: z.literal(true),
    user: z.string().max(32),
    boot: z.boolean(),
    rootConfirmed: z.literal(true).optional(),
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
  const audit = { actor: '', target: 'local', action: 'status' };
  try {
    if (process.env.SERVERMON_ORCA_DISABLED === '1')
      return fail('Orca is disabled by the host administrator.', 404);
    const session = await getSession().catch(() => null);
    if (!session) return fail('Sign in to use Orca.', 401);
    const c = await currentConfig();
    const host = req.headers.get('host') ?? '';
    if (
      (c && host !== new URL(c.app).host) ||
      (req.method === 'POST' && req.headers.get('origin') !== (c?.app ?? 'https://' + host))
    )
      return fail('Use the approved ServerMon origin.', 403);
    const owner =
      c?.owner ??
      z.object({ user: z.object({ id: z.string().regex(/^[0-9a-f]{24}$/) }) }).safeParse(session)
        .data?.user.id;
    const actor = owner && (await authorize({ owner }, session));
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
    audit.actor = actor.user.id;
    if (!c && !setupAllowed())
      return fail(
        'Orca is disabled or has incomplete environment settings. Check the host configuration.',
        404
      );
    if (!c && (process.env.JWT_SECRET?.length ?? 0) < 32)
      return fail('ServerMon needs a persistent JWT_SECRET of at least 32 characters.', 503);
    if (req.method === 'GET') {
      if (!c) {
        if (new URL(req.url).searchParams.has('widget')) return reply({ status: 'Set up' });
        const suggested = guidedConfig({ host, user: 'developer', owner: actor.user.id });
        if (!suggested) return fail('Open ServerMon using its HTTPS domain to set up Orca.', 400);
        return reply({
          setup: {
            ...(await hostOptions()),
            app: suggested.app,
            client: suggested.client,
            hub: await hubLink(suggested),
            owner: actor.user.id,
          },
        });
      }
      const gateway = c.guided
        ? await ensureGateway(c).then(
            () => challenge(),
            () => null
          )
        : undefined;
      return reply({
        ...(await inspect(c)),
        ...counters,
        operations: await history(),
        ...(c.guided ? { guided: true, gateway, hub: await hubLink(c) } : {}),
      });
    }
    if (
      !req.headers.get('content-type')?.startsWith('application/json') ||
      Number(req.headers.get('content-length') ?? Infinity) > 1024
    )
      return fail('Expected a small JSON request.', 400);
    const body: unknown = await req.json().catch(() => null);
    const setup = setupCommand.safeParse(body).data;
    if (setup) {
      audit.action = 'setup';
      if (setup.user === 'root' && !setup.rootConfirmed)
        return fail('Confirm full root access before installing Orca.', 400);
      const plan = guidedConfig({ host, user: setup.user, owner: actor.user.id });
      if (!plan || (c && (!c.guided || c.user !== setup.user)))
        return fail('This installation is already configured or the host is invalid.', 409);
      if (!(await hostOptions()).users.includes(plan.user))
        return fail('Select a developer account approved on this host.', 403);
      if (!c && !(await register(plan)))
        return fail('Setup already started. Refresh to check progress.', 409);
      await ensureGateway(plan).catch(() => {
        throw new OrcaError('The loopback gateway could not start. Check port 8919 and refresh.');
      });
      const job = await reserve(plan, 'install', setup.boot);
      if (!job) return fail('Another operation is running.', 409);
      logger.info('Orca setup approved', { ...audit, user: plan.user, boot: setup.boot });
      after(async () => {
        await execute(plan, job).catch(() => logger.error('Setup interrupted', audit));
      });
      return reply({ id: job.id }, 202);
    }
    if (!c) return fail('Complete Orca setup first.', 400);
    const input = command.safeParse(body).data;
    if (!input) return fail('Invalid command.', 400);
    const { action, confirmed, device } = input;
    audit.action = action;
    if (
      ((c.guided && action === 'enable') ||
        ['install', 'update', 'restart', 'stop', 'uninstall', 'pair', 'revoke'].includes(action)) &&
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
      if (c.guided) await ensureGateway(c);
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
