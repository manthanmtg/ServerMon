import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import connectDB from '@/lib/db';
import { createLogger } from '@/lib/logger';
import type { DatabaseTemplateId, ManagedDatabaseDTO } from '@/modules/databases/types';
import { DatabaseFault, requireState } from './runtime';
import { DiscoveryError } from './discovery';

const log = createLogger('databases:setup');

export const endpointOptions = z
  .strictObject({
    tlsMode: z.enum(['letsencrypt', 'private']).default('letsencrypt'),
    port: z.number().int().min(1024).max(65535).optional(),
    srv: z.enum(['manual', 'cloudflare']).optional(),
    manageFirewall: z.boolean().optional(),
    allowAll: z.boolean().optional(),
    cidrs: z.array(z.union([z.cidrv4(), z.cidrv6()])).max(64),
  })
  .refine(({ allowAll, cidrs }) => (allowAll === true ? cidrs.length === 0 : cidrs.length > 0));

export type SetupPlan = {
  nodeId: string;
  id: string;
  host: string;
  engine: DatabaseTemplateId;
  localPort: number;
  actor: string;
  cli: boolean;
  endpoint: z.infer<typeof endpointOptions>;
};

// Only the hub holds publication intent. Credentials stay sealed on the database host.
type RecordOfSetup = SetupPlan & {
  _id: string;
  deployKey: string;
  backupKey: string;
  startedAt: Date;
  stage: 'deploy' | 'backup' | 'publish' | 'failed';
  error?: string;
};

const key = (nodeId: string, id: string) => nodeId + ':' + id;
async function store() {
  const db = await connectDB();
  return db.connection.db!.collection<RecordOfSetup>('databaseSetups');
}

export async function scheduleSetup(plan: SetupPlan) {
  await (
    await store()
  ).insertOne({
    ...plan,
    _id: key(plan.nodeId, plan.id),
    deployKey: randomUUID(),
    backupKey: randomUUID(),
    startedAt: new Date(),
    stage: 'deploy',
  });
  log.info('Queued public database setup', { nodeId: plan.nodeId, id: plan.id, actor: plan.actor });
}

export async function setupStatuses(nodeId: string, ids: string[]) {
  const data = new Map<string, ManagedDatabaseDTO['setup']>();
  if (!ids.length) return data;
  const jobs = await (await store())
    .find({ _id: { $in: ids.map((id) => key(nodeId, id)) } })
    .toArray();
  for (const job of jobs) data.set(job.id, { stage: job.stage, error: job.error });
  return data;
}

export async function cancelSetup(nodeId: string, id: string) {
  const jobs = await store();
  // The publish claim and cancellation compete on the same document.
  const result = await jobs.deleteOne({ _id: key(nodeId, id), stage: { $ne: 'publish' } });
  if (!result.deletedCount && (await jobs.findOne({ _id: key(nodeId, id), stage: 'publish' })))
    throw new DatabaseFault('Publication is finishing. Disable the endpoint once it finishes.');
}

type Worker = {
  read: (job: SetupPlan) => Promise<ManagedDatabaseDTO | undefined>;
  enqueue: (
    job: SetupPlan,
    action: 'deploy' | 'backup',
    key: string,
    revision: number
  ) => Promise<void>;
  publish: (job: SetupPlan) => Promise<void>;
  hasEndpoint: (job: SetupPlan) => boolean;
};

export async function advanceSetup(job: RecordOfSetup, worker: Worker) {
  const jobs = await store();
  const match = { _id: job._id, stage: job.stage };
  if (worker.hasEndpoint(job)) {
    await jobs.deleteOne(match);
    return;
  }
  try {
    // A worker restart at the publication boundary must never reopen a revoked listener.
    requireState(
      job.stage !== 'publish',
      'Publication was interrupted. Review Network & TLS before publishing again.'
    );
    requireState(
      Date.now() - job.startedAt.getTime() < 30 * 60_000,
      'Setup timed out. Check the database host and finish setup from the deployment card.'
    );
    const db = await worker.read(job);
    if (!db) return; // A disconnected Fleet host may reconnect before the deadline.
    requireState(
      db.id === job.id &&
        db.templateId === job.engine &&
        db.port === job.localPort &&
        db.certificateHost === job.host &&
        !db.retiredAt &&
        !db.restoring &&
        !db.managedBy,
      'The database changed. Review the deployment before publishing.'
    );
    const op = db.operation;
    if (!op && db.status === 'draft' && db.revision === 1 && job.stage === 'deploy') {
      await worker.enqueue(job, 'deploy', job.deployKey, 1);
      return;
    }
    const deploy = op?.id === job.deployKey && op.action === 'deploy' && db.revision === 2;
    const backup = op?.id === job.backupKey && op.action === 'backup' && db.revision === 3;
    requireState(
      op && (deploy || backup),
      'Another operation changed this database. Review it before publishing.'
    );
    if (op.state === 'queued' || op.state === 'running') return;
    requireState(
      op.state === 'succeeded',
      deploy
        ? 'Deployment failed. Check the operation before retrying.'
        : 'Initial backup failed. Check backup storage and retry in Recovery.'
    );
    requireState(
      db.status === 'running' && db.observed?.healthy,
      'A successful health check is required before publication.'
    );
    if (deploy) {
      // Persist the next step before the RPC. Replaying the same key is idempotent on the host.
      if (
        job.stage === 'deploy' &&
        !(await jobs.updateOne(match, { $set: { stage: 'backup' } })).modifiedCount
      )
        return;
      match.stage = 'backup';
      await worker.enqueue(job, 'backup', job.backupKey, 2);
      return;
    }
    requireState(
      job.stage === 'backup' && db.lastBackupAt,
      'A completed initial backup is required.'
    );
    if (!(await jobs.updateOne(match, { $set: { stage: 'publish' } })).modifiedCount) return;
    match.stage = 'publish';
    await worker.publish(job);
    await jobs.deleteOne(match);
    log.info('Published new database', { nodeId: job.nodeId, id: job.id, actor: job.actor });
  } catch (err) {
    const error =
      err instanceof DatabaseFault || err instanceof DiscoveryError
        ? err.message
        : 'Setup stopped. Check the host, DNS and gateway settings before retrying.';
    await jobs.updateOne(match, { $set: { stage: 'failed', error } });
    log.warn('Public database setup stopped', { id: job.id, stage: match.stage });
  }
}

export async function processSetups(worker: Worker) {
  const jobs = await store();
  await jobs.deleteMany({ stage: 'failed', startedAt: { $lt: new Date(Date.now() - 86400_000) } });
  const queue = await jobs.find({ stage: { $ne: 'failed' } }).toArray();
  // One serial worker per hub, with bounded parallelism across different deployments.
  const pending = queue.values();
  await Promise.all(
    Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (const job of pending) await advanceSetup(job, worker);
    })
  );
}
