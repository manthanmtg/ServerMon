// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ManagedDatabaseDTO } from '@/modules/databases/types';
import { DiscoveryError } from './discovery';
import {
  advanceSetup,
  cancelSetup,
  endpointOptions,
  processSetups,
  scheduleSetup,
  setupStatuses,
} from './setup';

const jobs = vi.hoisted(() => ({
  insertOne: vi.fn(),
  find: vi.fn(),
  findOne: vi.fn(),
  updateOne: vi.fn(),
  deleteOne: vi.fn(),
  deleteMany: vi.fn(),
}));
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
  hasEndpoint: vi.fn<() => boolean>(),
};
function observation(
  action: 'backup' | 'deploy' = 'backup',
  state = 'succeeded',
  overrides: Partial<ManagedDatabaseDTO> = {}
) {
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
    ...overrides,
  } as ManagedDatabaseDTO;
}
beforeEach(() => {
  vi.resetAllMocks();
  jobs.insertOne.mockResolvedValue({ acknowledged: true });
  jobs.find.mockReturnValue({ toArray: vi.fn().mockResolvedValue([]) });
  jobs.findOne.mockResolvedValue(null);
  jobs.updateOne.mockResolvedValue({ modifiedCount: 1 });
  jobs.deleteOne.mockResolvedValue({ deletedCount: 1 });
  jobs.deleteMany.mockResolvedValue({ deletedCount: 0 });
  worker.hasEndpoint.mockReturnValue(false);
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

describe('endpointOptions', () => {
  it('defaults tlsMode to letsencrypt and accepts allowAll only with empty cidrs', () => {
    expect(endpointOptions.parse({ allowAll: true, cidrs: [] })).toEqual({
      tlsMode: 'letsencrypt',
      allowAll: true,
      cidrs: [],
    });
    expect(endpointOptions.safeParse({ allowAll: true, cidrs: ['192.0.2.1/32'] }).success).toBe(
      false
    );
    expect(endpointOptions.safeParse({ cidrs: [] }).success).toBe(false);
    expect(endpointOptions.safeParse({ allowAll: false, cidrs: [] }).success).toBe(false);
  });

  it('rejects out-of-range ports, invalid CIDRs, and unknown keys', () => {
    expect(endpointOptions.safeParse({ cidrs: ['192.0.2.0/24'], port: 1023 }).success).toBe(false);
    expect(endpointOptions.safeParse({ cidrs: ['192.0.2.0/24'], port: 65536 }).success).toBe(false);
    expect(endpointOptions.safeParse({ cidrs: ['not-a-cidr'] }).success).toBe(false);
    expect(endpointOptions.safeParse({ cidrs: ['2001:db8::/32'], extra: true }).success).toBe(
      false
    );
  });
});

describe('setup persistence helpers', () => {
  it('schedules a new setup record in deploy stage with generated UUID keys', async () => {
    await scheduleSetup({
      nodeId: plan.nodeId,
      id: plan.id,
      host: plan.host,
      engine: plan.engine,
      localPort: plan.localPort,
      actor: plan.actor,
      cli: true,
      endpoint: plan.endpoint,
    });
    expect(jobs.insertOne).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: 'hub:example',
        stage: 'deploy',
        cli: true,
        deployKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
        backupKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
        startedAt: expect.any(Date),
      })
    );
  });

  it('returns an empty map without querying when setupStatuses receives no ids', async () => {
    const result = await setupStatuses('hub', []);
    expect(result.size).toBe(0);
    expect(jobs.find).not.toHaveBeenCalled();
  });

  it('maps setup records by database id with stage and error', async () => {
    jobs.find.mockReturnValue({
      toArray: vi.fn().mockResolvedValue([
        { id: 'db-a', stage: 'deploy' },
        { id: 'db-b', stage: 'failed', error: 'Setup timed out.' },
      ]),
    });
    const result = await setupStatuses('node-1', ['db-a', 'db-b']);
    expect(jobs.find).toHaveBeenCalledWith({
      _id: { $in: ['node-1:db-a', 'node-1:db-b'] },
    });
    expect(result.get('db-a')).toEqual({ stage: 'deploy', error: undefined });
    expect(result.get('db-b')).toEqual({ stage: 'failed', error: 'Setup timed out.' });
  });

  it('cancels non-publish setups and rejects cancellation during publication', async () => {
    await expect(cancelSetup('hub', 'example')).resolves.toBeUndefined();
    expect(jobs.deleteOne).toHaveBeenCalledWith({ _id: 'hub:example', stage: { $ne: 'publish' } });

    jobs.deleteOne.mockResolvedValueOnce({ deletedCount: 0 });
    jobs.findOne.mockResolvedValueOnce({ _id: 'hub:example', stage: 'publish' });
    await expect(cancelSetup('hub', 'example')).rejects.toThrow(/Publication is finishing/);

    jobs.deleteOne.mockResolvedValueOnce({ deletedCount: 0 });
    jobs.findOne.mockResolvedValueOnce(null);
    await expect(cancelSetup('hub', 'example')).resolves.toBeUndefined();
  });
});

describe('advanceSetup lifecycle', () => {
  it('removes the job without reading the host when the endpoint already exists', async () => {
    worker.hasEndpoint.mockReturnValue(true);
    await advanceSetup(plan, worker);
    expect(jobs.deleteOne).toHaveBeenCalledWith({ _id: plan._id, stage: 'backup' });
    expect(worker.read).not.toHaveBeenCalled();
    expect(worker.publish).not.toHaveBeenCalled();
  });

  it('fails setups older than 30 minutes without reading the host', async () => {
    await advanceSetup({ ...plan, startedAt: new Date(Date.now() - 31 * 60_000) }, worker);
    expect(worker.read).not.toHaveBeenCalled();
    expect(jobs.updateOne).toHaveBeenCalledWith(
      { _id: plan._id, stage: 'backup' },
      { $set: { stage: 'failed', error: expect.stringMatching(/timed out/) } }
    );
  });

  it('waits silently when the host database is unreachable or an operation is still active', async () => {
    worker.read.mockResolvedValueOnce(undefined);
    await advanceSetup(plan, worker);
    expect(jobs.updateOne).not.toHaveBeenCalled();
    expect(worker.enqueue).not.toHaveBeenCalled();

    worker.read.mockResolvedValueOnce(observation('backup', 'running'));
    await advanceSetup(plan, worker);
    expect(jobs.updateOne).not.toHaveBeenCalled();
    expect(worker.publish).not.toHaveBeenCalled();
  });

  it('fails when host metadata changed or the database is retired or restoring', async () => {
    worker.read.mockResolvedValueOnce(observation('backup', 'succeeded', { port: 5433 }));
    await advanceSetup(plan, worker);
    expect(jobs.updateOne).toHaveBeenLastCalledWith(
      { _id: plan._id, stage: 'backup' },
      { $set: { stage: 'failed', error: expect.stringMatching(/database changed/) } }
    );

    worker.read.mockResolvedValueOnce(
      observation('backup', 'succeeded', { retiredAt: new Date().toISOString() })
    );
    await advanceSetup(plan, worker);
    expect(jobs.updateOne).toHaveBeenLastCalledWith(
      { _id: plan._id, stage: 'backup' },
      { $set: { stage: 'failed', error: expect.stringMatching(/database changed/) } }
    );
  });

  it('enqueues the initial deploy for a fresh draft database at revision 1', async () => {
    worker.read.mockResolvedValue(
      observation('deploy', 'succeeded', { status: 'draft', revision: 1, operation: undefined })
    );
    await advanceSetup({ ...plan, stage: 'deploy' }, worker);
    expect(worker.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ id: plan.id }),
      'deploy',
      plan.deployKey,
      1
    );
  });

  it('fails when an unrelated operation replaced the setup operation or deploy failed', async () => {
    worker.read.mockResolvedValueOnce(
      observation('deploy', 'succeeded', {
        operation: { action: 'deploy', id: 'other-op', state: 'succeeded' },
      } as Partial<ManagedDatabaseDTO>)
    );
    await advanceSetup({ ...plan, stage: 'deploy' }, worker);
    expect(jobs.updateOne).toHaveBeenLastCalledWith(
      { _id: plan._id, stage: 'deploy' },
      { $set: { stage: 'failed', error: expect.stringMatching(/Another operation/) } }
    );

    worker.read.mockResolvedValueOnce(observation('deploy', 'failed'));
    await advanceSetup({ ...plan, stage: 'deploy' }, worker);
    expect(jobs.updateOne).toHaveBeenLastCalledWith(
      { _id: plan._id, stage: 'deploy' },
      { $set: { stage: 'failed', error: expect.stringMatching(/Deployment failed/) } }
    );
  });

  it('requires a healthy running database and completed initial backup before publishing', async () => {
    worker.read.mockResolvedValueOnce(
      observation('backup', 'succeeded', {
        observed: { healthy: false },
      } as Partial<ManagedDatabaseDTO>)
    );
    await advanceSetup(plan, worker);
    expect(jobs.updateOne).toHaveBeenLastCalledWith(
      { _id: plan._id, stage: 'backup' },
      { $set: { stage: 'failed', error: expect.stringMatching(/health check/) } }
    );

    worker.read.mockResolvedValueOnce(
      observation('backup', 'succeeded', { lastBackupAt: undefined })
    );
    await advanceSetup(plan, worker);
    expect(jobs.updateOne).toHaveBeenLastCalledWith(
      { _id: plan._id, stage: 'backup' },
      { $set: { stage: 'failed', error: expect.stringMatching(/initial backup/) } }
    );
    expect(worker.publish).not.toHaveBeenCalled();
  });

  it('advances deploy to backup only when the stage transition succeeds', async () => {
    worker.read.mockResolvedValue(observation('deploy'));
    jobs.updateOne.mockResolvedValueOnce({ modifiedCount: 0 });
    await advanceSetup({ ...plan, stage: 'deploy' }, worker);
    expect(worker.enqueue).not.toHaveBeenCalled();

    jobs.updateOne.mockResolvedValueOnce({ modifiedCount: 1 });
    await advanceSetup({ ...plan, stage: 'deploy' }, worker);
    expect(worker.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ id: plan.id }),
      'backup',
      plan.backupKey,
      2
    );
  });

  it('publishes, deletes the job, and preserves DiscoveryError messages on publish failure', async () => {
    const claimedStages: string[] = [];
    jobs.updateOne.mockImplementation(async (filter: { stage: string }) => {
      claimedStages.push(filter.stage);
      return { modifiedCount: 1 };
    });

    await advanceSetup(plan, worker);
    expect(claimedStages).toEqual(['backup']);
    expect(jobs.updateOne).toHaveBeenCalledWith(expect.objectContaining({ _id: plan._id }), {
      $set: { stage: 'publish' },
    });
    expect(worker.publish).toHaveBeenCalledWith(plan);
    expect(jobs.deleteOne).toHaveBeenCalledWith({ _id: plan._id, stage: 'publish' });

    worker.publish.mockRejectedValueOnce(new DiscoveryError('DNS record already exists.'));
    await advanceSetup(plan, worker);
    expect(claimedStages).toEqual(['backup', 'backup', 'publish']);
    expect(jobs.updateOne).toHaveBeenLastCalledWith(
      { _id: plan._id, stage: 'publish' },
      { $set: { stage: 'failed', error: 'DNS record already exists.' } }
    );
  });
});

describe('processSetups', () => {
  it('prunes failed setups older than 24 hours and processes queued non-failed setups', async () => {
    const secondPlan = { ...plan, _id: 'hub:second', id: 'second' };
    jobs.find.mockReturnValue({
      toArray: vi.fn().mockResolvedValue([plan, secondPlan]),
    });
    worker.hasEndpoint.mockReturnValue(true);

    await processSetups(worker);

    expect(jobs.deleteMany).toHaveBeenCalledWith({
      stage: 'failed',
      startedAt: { $lt: expect.any(Date) },
    });
    expect(jobs.find).toHaveBeenCalledWith({ stage: { $ne: 'failed' } });
    expect(jobs.deleteOne).toHaveBeenCalledWith({ _id: plan._id, stage: 'backup' });
    expect(jobs.deleteOne).toHaveBeenCalledWith({ _id: secondPlan._id, stage: 'backup' });
  });
});
