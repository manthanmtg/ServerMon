import { dataRootSchema } from '@/modules/databases/storage';
import { randomUUID } from 'node:crypto';
import { rm, readdir } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import connectDB from '@/lib/db';
import { createLogger } from '@/lib/logger';
import ManagedDatabase, { type IManagedDatabase } from '@/models/ManagedDatabase';
import { backupDue, createBackup, restoreBackup, listBackups, verifyBackup } from './backup';
import {
  prepareEngine,
  probeEngine,
  tlsStatus,
  engineMetrics,
  rotatePassword,
  setReader,
} from './engine';
import {
  checkPath,
  inspectDataRoot,
  requestHash,
  checkExclusiveMount,
  DatabaseFault,
  docker,
  engineInput,
  inspect,
  instanceId,
  labels,
  network,
  openSealed,
  removeExplorer,
  requireState,
  seal,
} from './runtime';
import { createManagedDatabase, idleFilter, passwordSchema, hostname } from './service';
import { getDatabaseTemplate } from './templates';
import { drillDirectory, runPurgeDrill } from './purgeDrill';

const log = createLogger('databases:worker');
export const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.enum([
      'start',
      'stop',
      'restart',
      'deploy',
      'transfer',
      'backup',
      'check',
      'dropReader',
      'retire',
    ]),
  }),
  z.object({ action: z.literal('renew'), host: hostname.optional() }),
  z.object({ action: z.literal('configure'), backupHours: z.number().int().min(0).max(168) }),
  z.object({ action: z.enum(['rotate', 'reader']), password: passwordSchema }),
  z.object({
    action: z.literal('restore'),
    backupId: z.uuid(),
    name: z.string().min(1).max(80),
    port: z.number().int().min(1).max(65535),
    password: passwordSchema,
    publicHost: hostname.optional(),
    dataRoot: dataRootSchema.optional(),
  }),
  z.object({ action: z.literal('purge'), confirm: z.string().min(1) }),
]);
type Action = z.infer<typeof actionSchema>;
type Step = (text: string) => Promise<void>;
const now = () => new Date().toISOString();
const lease = () => new Date(Date.now() + 180000);
export async function enqueue(
  db: IManagedDatabase,
  input: Action,
  actor: string,
  id: string = randomUUID(),
  revision = db.revision
) {
  const key = instanceId(db);
  // Normalize optional fields and property order for retries from different clients.
  const command = actionSchema.parse(input);
  const fingerprint = requestHash([actor, command]);
  if (db.operation?.id === id) {
    requireState(fingerprint === db.operation.fingerprint, 'Idempotency key already used');
    return { operationId: id };
  }
  if (db.pendingCredentials)
    requireState(
      command.action === 'check',
      'Verify the previously interrupted password change with Check now'
    );
  requireState(db.owner && !db.restoring, 'Instance needs migration or restore verification');
  requireState(!db.retiredAt || ['purge', 'restore'].includes(command.action), 'Instance retired');
  if (command.action === 'purge')
    requireState(
      db.retiredAt && command.confirm === db.name,
      'Retire first and enter the exact database name'
    );
  const operation = {
    id,
    action: command.action,
    actor,
    state: 'queued',
    updatedAt: now(),
    stage: 'Waiting for worker',
    // Capture the requested disk before a restore waits in the queue.
    restoreRootPin:
      command.action === 'restore' && command.dataRoot
        ? await inspectDataRoot(command.dataRoot)
        : undefined,
    payload: seal(key + id, command),
    fingerprint,
  };
  const result = await ManagedDatabase.updateOne(
    {
      _id: db._id,
      revision,
      ...idleFilter,
      requestIds: { $ne: id },
      ...(command.action === 'check' &&
      db.operation?.state === 'interrupted' &&
      ['check', 'rotate', 'reader', 'dropReader', 'start', 'stop', 'restart', 'backup'].includes(
        db.operation.action
      )
        ? { 'operation.state': 'interrupted', 'operation.id': db.operation.id }
        : {}),
    },
    {
      $set: { operation },
      $inc: { revision: 1 },
      $push: {
        requestIds: { $each: [id], $slice: -4096 },
        audit: { $each: [now() + ' ' + actor + ' queued ' + command.action], $slice: -100 },
      },
    }
  );
  requireState(result.modifiedCount, 'Operation pending, repeated or revision changed');
  return { operationId: id };
}
async function ready(db: IManagedDatabase, fresh = false) {
  const input = engineInput(db, fresh);
  for (let i = 0; i < 50; i++) {
    if ((await inspect(db))?.State.Running) {
      try {
        await probeEngine(input);
        return;
      } catch {
        /* engine may still be initializing */
      }
    }
    await delay(1500);
  }
  throw new DatabaseFault('Authenticated database readiness check failed');
}
async function observe(db: IManagedDatabase) {
  const start = Date.now();
  const info = await inspect(db);
  if (!info?.State.Running) {
    db.status = info ? 'stopped' : 'failed';
    db.observed = {
      checkedAt: now(),
      healthy: false,
      error: info ? 'Stopped' : 'Container missing',
    };
    return;
  }
  const engine = engineInput(db);
  await probeEngine(engine);
  const latencyMs = Date.now() - start;
  const tls = await tlsStatus(engine);
  const metrics = await engineMetrics(engine).catch(() => ({}));
  const [cpu, memory] = (
    await docker(
      ['stats', '--no-stream', '--format', '{{.CPUPerc}}|{{.MemUsage}}', info.Id],
      10000
    ).catch(() => '')
  ).split('|');
  db.observed = {
    ...metrics,
    latencyMs,
    checkedAt: now(),
    healthy: true,
    expiresAt: tls.expiresAt,
    cpu,
    memory,
    diskFreeBytes: await checkPath(db),
    restarts: info.RestartCount,
    binding: '127.0.0.1:' + db.port,
  };
  db.status = 'running';
  return tls.renew;
}
async function snapshot(db: IManagedDatabase) {
  const info = await inspect(db);
  requireState(info?.State.Running, 'Backup requires a running database');
  await createBackup({ ...engineInput(db), id: instanceId(db) });
  db.lastBackupAt = new Date();
}
async function deploy(db: IManagedDatabase, step: Step, renew?: { host?: string }) {
  const id = instanceId(db);
  await step('Checking storage and Docker ownership');
  const free = await checkPath(db, !db.containerId && !db.lastDeployedAt);
  requireState(free > 512 * 1024 * 1024, 'Less than 512 MiB available');
  const old = await inspect(db);
  await checkExclusiveMount(db.dataPath, old?.Id);
  const fresh = !db.lastDeployedAt && (await readdir(db.dataPath)).length === 0;
  requireState(
    !db.lastDeployedAt || old,
    'Missing prior container. Inspect storage before recovery.'
  );
  const input = engineInput(db, fresh);
  if (renew) {
    input.renewCertificate = true;
    if (renew.host) input.host = renew.host;
  }
  const net = await network(db);
  await step('Resolving pinned Docker image');
  if (!db.digest) {
    await docker(['pull', db.image], 240000);
    db.digest = await docker(['image', 'inspect', '--format', '{{.Id}}', db.image]);
  }
  requireState(/^sha256:[a-f0-9]{64}$/.test(db.digest), 'Invalid image fingerprint');
  await docker(['image', 'inspect', '--format', '{{.Id}}', db.digest]);
  if (old && db.lastDeployedAt) {
    await step('Making recovery point');
    if (old.State.Running) await snapshot(db);
    else {
      const last = (await listBackups(id))[0];
      requireState(last, 'A verified backup is required before redeploying');
      await verifyBackup(id, last.id);
    }
  }
  await step('Preparing private listener');
  await removeExplorer(db);
  const prior = input.containerName + '-previous';
  const previousHost = db.host;
  const args = await prepareEngine(input);
  if (old) {
    try {
      if (old.State.Running) await docker(['stop', '-t', '60', old.Id], 80000);
      await docker(['rename', old.Id, prior]);
    } catch (error) {
      await args.rollbackTls();
      if (old.State.Running && !(await inspect(db))?.State.Running) await docker(['start', old.Id]);
      throw error;
    }
  }
  db.status = 'deploying';
  const mount = getDatabaseTemplate(db.templateId).dataMountPath;
  db.containerId = undefined;
  db.containerName = input.containerName;
  try {
    const created = await docker([
      'create',
      '--name',
      input.containerName,
      ...labels(id, 'db'),
      '--network',
      net,
      '--restart',
      db.restartPolicy,
      '--memory',
      String(db.memoryMb ?? 1024) + 'm',
      '--cpus',
      String(db.cpus ?? 1),
      '-p',
      '127.0.0.1:' + db.port + ':' + db.internalPort,
      ...(db.dataRoot
        ? ['--mount', 'type=bind,source=' + db.dataPath + ',target=' + mount]
        : ['-v', db.dataPath + ':' + mount]),
      ...args.beforeImage,
      db.digest,
      ...args.afterImage,
    ]);
    requireState(/^[a-f0-9]{64}$/.test(created), 'Invalid container id');
    db.containerId = created;
    await step('Starting container and verifying TLS login');
    db.host = input.host;
    await docker(['start', created]);
    await ready(db, fresh);
    await observe(db);
    db.lastDeployedAt = new Date();
  } catch (error) {
    db.status = 'failed';
    db.host = previousHost;
    if (old) {
      await args.rollbackTls();
      const replacement = await inspect(db);
      if (replacement) {
        if (replacement.State.Running) await docker(['stop', '-t', '60', replacement.Id], 80000);
        await docker(['rm', replacement.Id]);
      }
      await docker(['rename', old.Id, input.containerName]);
      db.containerId = old.Id;
      if (old.State.Running) {
        await docker(['start', old.Id]);
        await ready(db);
        await observe(db);
      }
    }
    throw error;
  }
  if (old) await docker(['rm', old.Id]);
}
async function restore(
  db: IManagedDatabase,
  command: Extract<Action, { action: 'restore' }>,
  step: Step
) {
  await step('Verifying backup integrity');
  await verifyBackup(instanceId(db), command.backupId);
  const dto = await createManagedDatabase(
    {
      ...command,
      templateId: db.templateId,
      version: db.version,
      username: db.username,
      databaseName: db.databaseName,
      sslMode: 'require',
      publicRoute: false,
      cpus: db.cpus,
      memoryMb: db.memoryMb,
    },
    db.owner,
    db.operation?.actor,
    true,
    db.operation?.restoreRootPin
  );
  const target = await ManagedDatabase.findById(dto.id).orFail();
  try {
    await deploy(target, step);
    await step('Restoring into isolated instance ' + target.name);
    const info = await inspect(target);
    requireState(info?.State.Running, 'Restore target unavailable');
    await restoreBackup(instanceId(db), command.backupId, {
      ...engineInput(target, true),
    });
    await observe(target);
    target.restoring = false;
    target.audit?.push(now() + ' Restore completed and verified');
  } catch (e) {
    target.status = 'failed';
    const info = await inspect(target);
    if (info?.State.Running) await docker(['stop', '-t', '60', info.Id], 80000);
    throw e;
  } finally {
    await target.save();
  }
}
async function perform(db: IManagedDatabase, cmd: Action, step: Step) {
  const action = cmd.action;
  if (action === 'configure') {
    db.backupHours = cmd.backupHours;
    return;
  }
  if (cmd.action === 'transfer') {
    requireState(
      process.env.SERVERMON_DB_NODE_ID && db.owner === 'local' && db.lastDeployedAt,
      'Configure Fleet database tunnel and deploy first'
    );
    await observe(db);
    requireState(db.status === 'running', 'Healthy database required');
    await removeExplorer(db);
    await snapshot(db);
    db.owner = 'fleet';
    return;
  }
  if (cmd.action === 'deploy' || cmd.action === 'renew')
    return deploy(db, step, cmd.action === 'renew' ? cmd : undefined);
  if (cmd.action === 'restore') return restore(db, cmd, step);
  const info = await inspect(db);
  if (cmd.action === 'purge') {
    const id = instanceId(db);
    requireState(db.retiredAt && cmd.confirm === db.name, 'Retired database confirmation changed');
    await step('Checking retained backup and container ownership');
    if (db.containerId || db.lastDeployedAt) {
      const folder = path.dirname(db.dataPath);
      const free = await checkPath(db);
      requireState(!info?.State.Running, 'Stop before purge');
      requireState(
        !(await readdir(folder)).includes(drillDirectory),
        'Inspect the interrupted purge drill before retrying'
      );
      const [last] = await listBackups(id);
      requireState(last, 'No recovery point available');
      if (!last.restoredAt) {
        requireState(free > 512 * 1024 * 1024, 'Insufficient free space for a restore drill');
        await checkExclusiveMount(folder, info?.Id);
        await step('Testing newest backup in a disposable database');
        await runPurgeDrill(id, last.id, db);
      }
      await step('Rechecking verified backup before purge');
      const verified = await verifyBackup(id, last.id);
      requireState(
        verified.restoredAt && (await listBackups(id))[0]?.id === last.id,
        'Newest recovery point needs a successful restore drill'
      );
      await checkPath(db);
      const current = await inspect(db);
      requireState(
        !current?.State.Running && current?.Id === info?.Id,
        'Database changed during purge'
      );
      if (current) await docker(['rm', current.Id]);
      requireState(!(await inspect(db)), 'Container still exists');
      await checkExclusiveMount(folder);
      await network(db, true);
      if (db.dataRoot) await checkPath(db);
      await rm(path.dirname(db.dataPath), { recursive: true });
    }
    await db.deleteOne();
    return;
  }
  if (action === 'retire' || action === 'stop' || action === 'restart') {
    await removeExplorer(db);
    if (action === 'retire' && db.lastDeployedAt)
      requireState(info?.State.Running, 'Start the database first to take a final recovery point');
    if (info?.State.Running) {
      if (action === 'retire') await snapshot(db);
      await docker(['stop', '-t', '60', info.Id], 80000);
    }
    db.status = 'stopped';
    db.observed = { checkedAt: now(), healthy: false, error: 'Stopped' };
    if (action === 'retire') db.retiredAt = new Date();
    if (action !== 'restart') return;
  }
  requireState(info && db.containerId === info.Id, 'Deploy first');
  if (action === 'check' && db.pendingCredentials) {
    const input = engineInput(db);
    const pending = z
      .object({ password: passwordSchema })
      .parse(openSealed(instanceId(db), db.pendingCredentials));
    try {
      await probeEngine({ ...input, password: pending.password });
      db.credentials = db.pendingCredentials;
    } catch {
      await probeEngine(input);
    }
    db.pendingCredentials = undefined;
  }
  if (action === 'start' || action === 'restart') {
    await checkPath(db);
    await checkExclusiveMount(db.dataPath, info.Id);
    await docker(['start', info.Id]);
    await ready(db);
  } else if (action === 'backup') return snapshot(db);
  else if (cmd.action === 'rotate') {
    await removeExplorer(db);
    const input = engineInput(db);
    db.pendingCredentials = seal(instanceId(db), {
      password: cmd.password,
      adminPassword: input.adminPassword,
    });
    await step('Changing application credentials');
    await rotatePassword(input, cmd.password);
    await probeEngine({ ...input, password: cmd.password });
    db.credentials = db.pendingCredentials;
    db.pendingCredentials = undefined;
  } else if (cmd.action === 'reader' || cmd.action === 'dropReader') {
    await setReader(engineInput(db), cmd.action === 'reader' ? cmd.password : null);
    db.reader = cmd.action === 'reader';
  }
  await observe(db);
}
export async function runNext() {
  const db = await ManagedDatabase.findOneAndUpdate(
    { 'operation.state': 'queued' },
    { $set: { 'operation.state': 'running', 'operation.lease': lease() } },
    { sort: { 'operation.updatedAt': 1 }, returnDocument: 'after' }
  );
  if (!db?.operation) return false;
  const op = db.operation;
  const filter = { _id: db._id, 'operation.id': op.id, 'operation.state': 'running' };
  const timer = setInterval(
    () =>
      void ManagedDatabase.updateOne(filter, { $set: { 'operation.lease': lease() } }).catch(() =>
        log.error('Heartbeat failed')
      ),
    30000
  );
  async function step(stage: string) {
    if (!db) return;
    op.stage = stage;
    op.updatedAt = now();
    op.lease = lease();
    db.markModified('operation');
    db.$where = { 'operation.id': op.id, 'operation.state': 'running' };
    await db.save();
  }
  try {
    await step('Checking ' + op.action);
    const cmd = actionSchema.parse(openSealed(instanceId(db) + op.id, op.payload!));
    await perform(db, cmd, step);
    if (cmd.action === 'purge') {
      log.info('Purged retired database', { actor: op.actor, id: instanceId(db) });
      return true;
    }
    op.stage = op.action + ' completed';
    op.state = 'succeeded';
  } catch (e) {
    const safe =
      e instanceof DatabaseFault
        ? e.message
        : 'Check database configuration, credentials and storage';
    op.stage = op.stage + ' failed. ' + safe;
    op.state = 'failed';
    if (op.action === 'check' || db.pendingCredentials) {
      db.observed = { healthy: false, checkedAt: now(), error: 'Database check failed' };
      db.status = 'unknown';
    }
    if (
      ['start', 'restart', 'check', 'renew', 'deploy'].includes(op.action) &&
      db.status !== 'running'
    )
      db.status = 'failed';
    log.error('Operation failed', { id: instanceId(db), action: op.action, stage: op.stage });
  } finally {
    clearInterval(timer);
  }
  delete op.payload;
  delete op.lease;
  op.updatedAt = now();
  db.markModified('operation');
  db.audit = [...(db.audit ?? []), op.updatedAt + ' ' + op.actor + ' ' + op.stage].slice(-100);
  db.$where = { 'operation.id': op.id, 'operation.state': 'running' };
  await db.save();
  return true;
}
export async function monitor() {
  await ManagedDatabase.updateMany(
    { 'operation.state': 'running', 'operation.lease': { $lt: new Date() } },
    {
      $set: {
        'operation.state': 'interrupted',
        'operation.stage': 'Worker lost. Inspect instance before clearing operation.',
        status: 'unknown',
      },
    }
  );
  // A long backup or restore of a copy must not expire a healthy source's gateway.
  const observable = {
    explorerStatus: idleFilter.explorerStatus,
    $or: [
      { 'operation.state': idleFilter['operation.state'] },
      {
        'operation.state': { $in: ['queued', 'running'] },
        'operation.action': { $in: ['backup', 'restore'] },
      },
    ],
  };
  const rows = ManagedDatabase.find({
    ...observable,
    owner: { $exists: true },
    restoring: { $ne: true },
    containerId: { $exists: true },
    retiredAt: { $exists: false },
  }).cursor();
  await rows.eachAsync(
    async (db) => {
      let renew;
      try {
        renew = await observe(db);
      } catch {
        db.status = 'unknown';
        db.observed = { healthy: false, checkedAt: now(), error: 'Database check failed' };
      }
      const res = await ManagedDatabase.updateOne(
        { _id: db._id, revision: db.revision, ...observable },
        { $set: { status: db.status, observed: db.observed } }
      );
      if (!res.matchedCount || db.status !== 'running' || db.pendingCredentials) return;
      const op = db.operation;
      if (
        op &&
        (['running', 'queued'].includes(op.state) ||
          (op.state === 'failed' &&
            op.actor === 'scheduler' &&
            Date.now() - Date.parse(op.updatedAt) < 15 * 60_000))
      )
        return;
      try {
        if (renew) await enqueue(db, { action: 'renew' }, 'scheduler');
        else if (db.backupHours && backupDue(db.lastBackupAt, db.backupHours))
          await enqueue(db, { action: 'backup' }, 'scheduler');
      } catch {
        log.warn('Could not queue scheduled database operation', { id: instanceId(db) });
      }
    },
    { parallel: 4 }
  );
}
export function startJobs(setup?: () => Promise<void>) {
  const repeat = (task: () => Promise<unknown>, ms: number) => {
    const run = async () => {
      try {
        await connectDB();
        await task();
      } catch {
        log.error('Database worker tick failed');
      } finally {
        setTimeout(run, ms).unref();
      }
    };
    void run();
  };
  repeat(runNext, 1200);
  if (setup) repeat(setup, 3000);
  repeat(monitor, 60000);
}
