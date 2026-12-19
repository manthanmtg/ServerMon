import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import connectDB from '../db';
import { createLogger } from '../logger';
import { type Config } from './config';
import { hostCommand } from './host';
import { account, inspect, linux, OrcaError } from './runtime';

const log = createLogger('orca:service');
export const actions = [
  'install',
  'update',
  'start',
  'stop',
  'restart',
  'enable',
  'disable',
  'uninstall',
] as const;
type Action = (typeof actions)[number];
type Job = {
  _id: string;
  id: string;
  action: Action;
  actor: string;
  until: Date;
  stage: string;
  time: Date;
  result?: string;
  boot?: boolean;
};
async function jobs() {
  return (await connectDB()).connection.collection<Job>('orcaOperations');
}
export async function history() {
  const latest = await (await jobs()).find({}).sort({ time: -1 }).limit(12).toArray();
  return latest.map(({ id, action, time, until, result, stage, boot }) => ({
    id,
    action,
    time,
    boot,
    stage,
    result: result ?? (until.getTime() < Date.now() ? 'Interrupted. Check service state.' : null),
  }));
}
export async function reserve(c: Config, action: Action, boot = false) {
  if (c.mode !== 'managed' || !linux)
    throw new OrcaError('This installation is externally managed.');
  const db = await jobs();
  const now = new Date();
  const job: Job = {
    _id: 'local',
    id: randomUUID(),
    action,
    actor: c.owner,
    boot,
    stage: 'Checking service',
    time: now,
    until: new Date(Date.now() + (c.guided ? 1500000 : 900000)),
  };
  try {
    const last = await db.findOneAndReplace({ _id: 'local', until: { $lte: now } }, job, {
      upsert: true,
    });
    if (last) await db.insertOne({ ...last, _id: last.id });
  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e && e.code === 11000) return;
    throw e;
  }
  return job;
}

export async function execute(c: Config, job: Job) {
  const { id, actor, action } = job;
  const db = await jobs();
  const event = { id, actor, action, target: 'local' };
  log.info('Orca operation started', event);
  const stage = async (stage: string) => {
    const updated = await db.updateOne(
      { _id: 'local', id, until: { $gt: new Date() } },
      { $set: { stage } }
    );
    if (!updated.matchedCount) throw new OrcaError('Operation expired.');
  };
  let result = 'Completed';
  try {
    if (c.guided && action === 'install') {
      await stage('Preparing Linux dependencies and the user service');
      await hostCommand(c.user, 'prepare', job.boot ? 'boot' : 'session', 480000).catch(() => {
        throw new OrcaError(
          'Host preparation failed. Check apt, the installed Orca helper and the systemd user manager. Retry setup when available.'
        );
      });
    }
    if (c.guided && (action === 'start' || action === 'enable')) {
      await hostCommand(c.user, action === 'enable' ? 'linger' : 'start-manager', undefined, 65000);
    }
    const a = await account(c);
    const script = c.guided
      ? ''
      : await readFile(process.cwd() + '/scripts/orca-service.sh', 'utf8');
    const run = (op: string) =>
      c.guided
        ? hostCommand(c.user, op, undefined, op === 'stage' ? 600000 : 65000)
        : a.run(
            '/bin/bash',
            ['-c', script, 'orca-service', op, String(c.port), a.profile ?? ''],
            op === 'stage' ? 600000 : 65000
          );
    const initial = await inspect(c);
    if (initial.status === 'conflict')
      throw new OrcaError('Resolve the port or service ownership conflict first.');
    if (action === 'install' || action === 'update') {
      if (action === 'install' && initial.status === 'incompatible')
        throw new OrcaError('Use Update to replace the installed release.');
      await stage('Downloading and verifying the pinned desktop package');
      await run('stage');
      if ((await inspect(c)).status === 'conflict')
        throw new OrcaError('Port conflict. No changes activated.');
    }
    await stage('Applying user service changes');
    await run(action);
    if (c.guided && action === 'install' && job.boot) {
      await stage('Enabling auto-start');
      await run('enable');
    }
    if (['install', 'update', 'restart', 'start'].includes(action)) {
      await stage('Checking the web client and WebSocket handshake');
      const deadline = Math.min(Date.now() + 180000, job.until.getTime());
      for (let n = 0; Date.now() < deadline; n++) {
        await sleep(Math.min(1000 + n * 500, 5000));
        const next = await inspect(c);
        if (next.status === 'ready') return;
        if (next.service === 'failed' || next.status === 'conflict') break;
      }
      throw new OrcaError(
        'Readiness failed. Check the service and profile before retrying or restoring the previous release.'
      );
    }
  } catch (e) {
    result =
      e instanceof OrcaError
        ? e.message
        : 'Failed. Check package dependencies, unit ownership and the systemd user manager.';
  } finally {
    log.info('Orca operation finished', { ...event, result });
    await db.updateOne({ _id: 'local', id }, { $set: { result, until: new Date() } });
  }
}
