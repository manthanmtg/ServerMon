// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import type { ManagedDatabaseDTO } from '@/modules/databases/types';
import { advanceSetup } from './setup';

const jobs = vi.hoisted(() => ({ updateOne: vi.fn(), deleteOne: vi.fn() }));
vi.mock('@/lib/db', () => ({
  default: async () => ({ connection: { db: { collection: () => jobs } } }),
}));

const plan = {
  _id: 'hub:example',
  id: 'example',
  nodeId: 'hub',
  localPort: 5432,
  engine: 'postgres',
  actor: 'admin',
  host: 'orders.example.com',
  cli: false,
  endpoint: { cidrs: ['192.0.2.1/32'], tlsMode: 'letsencrypt', manageFirewall: true },
  deployKey: 'deploy-key',
  backupKey: 'backup-key',
  startedAt: new Date(),
  stage: 'backup',
} satisfies Parameters<typeof advanceSetup>[0];
const worker = {
  read: vi.fn(),
  enqueue: vi.fn(),
  publish: vi.fn(),
  hasEndpoint: () => false,
};
function observation(action: 'backup' | 'deploy' = 'backup', state = 'succeeded') {
  return {
    id: plan.id,
    templateId: plan.engine,
    port: plan.localPort,
    certificateHost: plan.host,
    status: 'running',
    observed: { healthy: true },
    revision: action === 'backup' ? 3 : 2,
    operation: { action, id: action === 'backup' ? plan.backupKey : plan.deployKey, state },
    lastBackupAt: new Date().toISOString(),
  } as ManagedDatabaseDTO;
}
beforeEach(() => {
  vi.resetAllMocks();
  jobs.updateOne.mockResolvedValue({ modifiedCount: 1 });
  worker.read.mockResolvedValue(observation());
});
it('stops on failed backups even if a previous backup timestamp exists', async () => {
  worker.read.mockResolvedValue(observation('backup', 'failed'));
  await advanceSetup(plan, worker);
  expect(jobs.updateOne).toHaveBeenCalledWith(
    { _id: plan._id, stage: 'backup' },
    { $set: { stage: 'failed', error: expect.stringMatching(/Initial backup failed/) } }
  );
  expect(worker.publish).not.toHaveBeenCalled();
});
it('records a backup submission failure against the advanced stage without leaking transport errors', async () => {
  worker.read.mockResolvedValue(observation('deploy'));
  worker.enqueue.mockRejectedValue(new Error('private transport details'));
  await advanceSetup({ ...plan, stage: 'deploy' }, worker);
  expect(jobs.updateOne).toHaveBeenLastCalledWith(
    { _id: plan._id, stage: 'backup' },
    { $set: { stage: 'failed', error: expect.stringMatching(/^Setup stopped/) } }
  );
  expect(worker.publish).not.toHaveBeenCalled();
});
it('never publishes if cancellation wins the final claim', async () => {
  jobs.updateOne.mockResolvedValue({ modifiedCount: 0 });
  await advanceSetup(plan, worker);
  expect(worker.publish).not.toHaveBeenCalled();
});
it('never repeats publication on a worker restart', async () => {
  await advanceSetup({ ...plan, stage: 'publish' }, worker);
  expect(worker.publish).not.toHaveBeenCalled();
  expect(worker.read).not.toHaveBeenCalled();
  expect(jobs.updateOne).toHaveBeenCalledWith(
    { _id: plan._id, stage: 'publish' },
    { $set: { stage: 'failed', error: expect.stringMatching(/interrupted/) } }
  );
});
