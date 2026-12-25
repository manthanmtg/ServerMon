/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  findById: vi.fn(),
  count: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  createIndexes: vi.fn(),
  opFind: vi.fn(),
  opUpdateOne: vi.fn(),
  opCreateIndexes: vi.fn(),
  enqueue: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/models/ManagedApp', () => ({
  default: {
    find: mocks.find,
    findById: mocks.findById,
    countDocuments: mocks.count,
    updateOne: mocks.update,
    updateMany: mocks.updateMany,
    createIndexes: mocks.createIndexes,
  },
}));
vi.mock('@/models/AppOperation', () => ({
  default: {
    find: mocks.opFind,
    updateOne: mocks.opUpdateOne,
    createIndexes: mocks.opCreateIndexes,
  },
}));
vi.mock('./application/enqueue-operation', async (original) => ({
  ...(await original<typeof import('./application/enqueue-operation')>()),
  enqueueAppOperation: mocks.enqueue,
}));
import {
  countDueGitAppAutoUpdates,
  migrateAppsAutoUpdate,
  reconcileAutoUpdateResults,
  runDueGitAppAutoUpdates,
} from './auto-update';
import { ActiveAppOperationError } from './repositories/operation-repository';
import { AppsWorkerUnavailableError } from './application/enqueue-operation';

describe('durable automatic scheduling', () => {
  const now = new Date('2026-09-06T12:00:00Z');
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockResolvedValue({ matchedCount: 1 });
    mocks.updateMany.mockResolvedValue({ modifiedCount: 0 });
    mocks.createIndexes.mockResolvedValue(undefined);
    mocks.opUpdateOne.mockResolvedValue({ matchedCount: 1 });
    mocks.opCreateIndexes.mockResolvedValue(undefined);
    mocks.opFind.mockReturnValue({
      sort: () => ({ limit: () => ({ lean: async () => [] }) }),
    });
  });
  function apps(ids: string[]) {
    mocks.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: async () =>
            ids.map((_id) => ({
              _id,
              autoUpdate: { enabled: true, scheduleGeneration: 2, nextRunAt: now },
            })),
        }),
      }),
    });
  }
  function operations(items: Array<Record<string, unknown>>) {
    mocks.opFind.mockReturnValue({
      sort: () => ({ limit: () => ({ lean: async () => items }) }),
    });
  }
  function appById(value: Record<string, unknown> | null) {
    mocks.findById.mockReturnValue({ lean: async () => value });
  }
  function legacyApps(items: Array<Record<string, unknown>>) {
    mocks.find.mockReturnValue({ lean: async () => items });
  }
  it('includes missing and null legacy deadlines', async () => {
    mocks.count.mockResolvedValue(2);
    expect(await countDueGitAppAutoUpdates(now)).toBe(2);
    expect(mocks.count).toHaveBeenCalledWith(
      expect.objectContaining({
        $or: [{ 'autoUpdate.nextRunAt': null }, { 'autoUpdate.nextRunAt': { $lte: now } }],
      })
    );
  });
  it('queues one stable occurrence and only records its id against the same deadline', async () => {
    apps(['a']);
    mocks.enqueue.mockResolvedValue({ operation: { id: 'op_a' } });
    expect(await runDueGitAppAutoUpdates(now)).toEqual({
      checked: 1,
      queued: 1,
      busy: 0,
      blocked: 0,
      failedToQueue: 0,
    });
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: 'auto',
        idempotencyKey: 'auto:a:2:2026-09-06T12:00:00.000Z',
      })
    );
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ 'autoUpdate.nextRunAt': now, 'autoUpdate.scheduleGeneration': 2 }),
      expect.any(Object)
    );
  });
  it('defers busy and unavailable apps without recording attempts or advancing deadlines', async () => {
    apps(['a', 'b', 'c']);
    mocks.enqueue
      .mockRejectedValueOnce(new ActiveAppOperationError('a'))
      .mockRejectedValueOnce(new AppsWorkerUnavailableError('missing'))
      .mockRejectedValueOnce(new Error('database error'));
    expect(await runDueGitAppAutoUpdates(now)).toEqual({
      checked: 3,
      queued: 0,
      busy: 1,
      blocked: 1,
      failedToQueue: 1,
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it('wraps the scheduler cursor when a cursor-bounded query returns empty', async () => {
    apps(['cursor-seed']);
    mocks.enqueue.mockResolvedValue({ operation: { id: 'op_seed' } });
    await runDueGitAppAutoUpdates(now);
    vi.clearAllMocks();
    mocks.update.mockResolvedValue({ matchedCount: 1 });
    mocks.opUpdateOne.mockResolvedValue({ matchedCount: 1 });
    mocks.opFind.mockReturnValue({
      sort: () => ({ limit: () => ({ lean: async () => [] }) }),
    });
    mocks.find
      .mockReturnValueOnce({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) })
      .mockReturnValueOnce({
        sort: () => ({
          limit: () => ({
            lean: async () => [
              {
                _id: 'wrapped',
                autoUpdate: { enabled: true, scheduleGeneration: 1, nextRunAt: now },
              },
            ],
          }),
        }),
      });
    mocks.enqueue.mockResolvedValue({ operation: { id: 'op_wrapped' } });
    expect(await runDueGitAppAutoUpdates(now)).toEqual({
      checked: 1,
      queued: 1,
      busy: 0,
      blocked: 0,
      failedToQueue: 0,
    });
    expect(mocks.find).toHaveBeenCalledTimes(2);
    expect(mocks.find.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        $and: expect.arrayContaining([
          expect.objectContaining({
            $or: expect.arrayContaining([
              { 'autoUpdate.nextRunAt': now, _id: { $gt: 'cursor-seed' } },
            ]),
          }),
        ]),
      })
    );
  });

  describe('reconcileAutoUpdateResults', () => {
    const startedAt = new Date('2026-09-06T11:58:00Z');
    const completedAt = new Date('2026-09-06T12:00:00Z');
    const scheduledFor = new Date('2026-09-06T11:55:00Z');

    it('reschedules cancelled automatic operations and clears retryAt', async () => {
      operations([
        {
          operationId: 'op_cancel',
          appId: 'app-1',
          status: 'cancelled',
          trigger: 'auto',
          scheduleGeneration: 3,
          scheduledFor,
        },
      ]);
      appById({ _id: 'app-1', autoUpdate: { enabled: true, scheduleGeneration: 3 } });

      await reconcileAutoUpdateResults();

      expect(mocks.update).toHaveBeenCalledWith(
        {
          _id: 'app-1',
          'autoUpdate.enabled': true,
          'autoUpdate.scheduleGeneration': 3,
          'autoUpdate.nextRunAt': scheduledFor,
        },
        {
          $set: { 'autoUpdate.nextRunAt': expect.any(Date) },
          $unset: { 'autoUpdate.retryAt': 1 },
        }
      );
      const nextRunAt = mocks.update.mock.calls[0][1].$set['autoUpdate.nextRunAt'] as Date;
      expect(nextRunAt.getTime()).toBeGreaterThan(scheduledFor.getTime());
      expect(mocks.opUpdateOne).toHaveBeenCalledWith(
        { operationId: 'op_cancel' },
        { $set: { autoUpdateProjectedAt: expect.any(Date) } }
      );
    });

    it('backs off transient failures and sets retryAt', async () => {
      operations([
        {
          operationId: 'op_fail',
          appId: 'app-1',
          status: 'failed',
          scheduleGeneration: 2,
          scheduledFor,
          startedAt,
          completedAt,
          error: { message: 'network timeout' },
        },
      ]);
      appById({
        _id: 'app-1',
        autoUpdate: {
          enabled: true,
          scheduleGeneration: 2,
          intervalMinutes: 60,
          consecutiveFailures: 1,
        },
      });

      await reconcileAutoUpdateResults();

      const expectedNext = new Date(completedAt.getTime() + 5 * 60_000);
      expect(mocks.update).toHaveBeenCalledWith(
        {
          _id: 'app-1',
          'autoUpdate.scheduleGeneration': 2,
          'autoUpdate.lastProjectedOperationId': { $ne: 'op_fail' },
          $or: [
            { 'autoUpdate.lastOperationId': 'op_fail' },
            { 'autoUpdate.lastOperationId': { $exists: false } },
            { 'autoUpdate.nextRunAt': scheduledFor },
          ],
        },
        {
          $set: {
            'autoUpdate.lastProjectedOperationId': 'op_fail',
            'autoUpdate.lastOperationId': 'op_fail',
            'autoUpdate.lastRunAt': completedAt,
            'autoUpdate.lastStatus': 'failed',
            'autoUpdate.lastError': 'network timeout',
            'autoUpdate.consecutiveFailures': 2,
            'autoUpdate.lastAttemptAt': startedAt,
            'autoUpdate.nextRunAt': expectedNext,
            'autoUpdate.retryAt': expectedNext,
          },
        }
      );
    });

    it('schedules the full interval on configuration errors', async () => {
      operations([
        {
          operationId: 'op_cfg',
          appId: 'app-1',
          status: 'failed',
          scheduleGeneration: 2,
          completedAt,
          error: { message: 'Authentication failed for origin' },
        },
      ]);
      appById({
        _id: 'app-1',
        autoUpdate: {
          enabled: true,
          scheduleGeneration: 2,
          intervalMinutes: 30,
          consecutiveFailures: 0,
        },
      });

      await reconcileAutoUpdateResults();

      const expectedNext = new Date(completedAt.getTime() + 30 * 60_000);
      expect(mocks.update.mock.calls[0][1].$set['autoUpdate.nextRunAt']).toEqual(expectedNext);
      expect(mocks.update.mock.calls[0][1].$set['autoUpdate.retryAt']).toEqual(expectedNext);
    });

    it('defaults missing failure messages to Update failed', async () => {
      operations([
        {
          operationId: 'op_no_msg',
          appId: 'app-1',
          status: 'failed',
          completedAt,
        },
      ]);
      appById({
        _id: 'app-1',
        autoUpdate: { enabled: true, scheduleGeneration: 4, intervalMinutes: 60 },
      });

      await reconcileAutoUpdateResults();

      expect(mocks.update.mock.calls[0][0]['autoUpdate.scheduleGeneration']).toBe(4);
      expect(mocks.update.mock.calls[0][1].$set['autoUpdate.lastError']).toBe('Update failed');
      expect(mocks.update.mock.calls[0][1].$set['autoUpdate.consecutiveFailures']).toBe(1);
    });

    it('projects unchanged operations without updating lastSuccessfulDeployAt', async () => {
      operations([
        {
          operationId: 'op_unchanged',
          appId: 'app-1',
          status: 'unchanged',
          scheduleGeneration: 1,
          completedAt,
          result: { commitSha: 'abc123' },
        },
      ]);
      appById({
        _id: 'app-1',
        autoUpdate: {
          enabled: true,
          scheduleGeneration: 1,
          intervalMinutes: 15,
          consecutiveFailures: 3,
        },
      });

      await reconcileAutoUpdateResults();

      const update = mocks.update.mock.calls[0][1];
      expect(update.$set['autoUpdate.lastStatus']).toBe('unchanged');
      expect(update.$set['autoUpdate.lastError']).toBe('');
      expect(update.$set['autoUpdate.consecutiveFailures']).toBe(0);
      expect(update.$set['autoUpdate.lastCheckCompletedAt']).toEqual(completedAt);
      expect(update.$set['autoUpdate.lastSuccessfulDeployAt']).toBeUndefined();
      expect(update.$set['autoUpdate.observedRemoteSha']).toBe('abc123');
      expect(update.$unset).toEqual({ 'autoUpdate.retryAt': 1 });
    });

    it('projects succeeded operations with deployment timestamp and observed SHA', async () => {
      operations([
        {
          operationId: 'op_ok',
          appId: 'app-1',
          status: 'succeeded',
          scheduleGeneration: 1,
          startedAt,
          completedAt,
          result: { commitSha: 'def456' },
        },
      ]);
      appById({
        _id: 'app-1',
        autoUpdate: { enabled: true, scheduleGeneration: 1, intervalMinutes: 20 },
      });

      await reconcileAutoUpdateResults();

      const set = mocks.update.mock.calls[0][1].$set;
      expect(set['autoUpdate.lastStatus']).toBe('updated');
      expect(set['autoUpdate.lastAttemptAt']).toEqual(startedAt);
      expect(set['autoUpdate.lastCheckCompletedAt']).toEqual(completedAt);
      expect(set['autoUpdate.lastSuccessfulDeployAt']).toEqual(completedAt);
      expect(set['autoUpdate.observedRemoteSha']).toBe('def456');
      expect(set['autoUpdate.nextRunAt']).toEqual(new Date(completedAt.getTime() + 20 * 60_000));
    });

    it('omits nextRunAt and retryAt when autoUpdate is disabled', async () => {
      operations([
        {
          operationId: 'op_disabled',
          appId: 'app-1',
          status: 'failed',
          scheduleGeneration: 1,
          completedAt,
          error: { message: 'boom' },
        },
      ]);
      appById({
        _id: 'app-1',
        autoUpdate: { enabled: false, scheduleGeneration: 1, intervalMinutes: 10 },
      });

      await reconcileAutoUpdateResults();

      const set = mocks.update.mock.calls[0][1].$set;
      expect(set['autoUpdate.nextRunAt']).toBeUndefined();
      expect(set['autoUpdate.retryAt']).toBeUndefined();
    });

    it('marks operations projected even when the app no longer exists', async () => {
      operations([
        {
          operationId: 'op_orphan',
          appId: 'missing-app',
          status: 'succeeded',
          completedAt,
        },
      ]);
      appById(null);

      await reconcileAutoUpdateResults();

      expect(mocks.update).not.toHaveBeenCalled();
      expect(mocks.opUpdateOne).toHaveBeenCalledWith(
        { operationId: 'op_orphan' },
        { $set: { autoUpdateProjectedAt: expect.any(Date) } }
      );
    });
  });

  describe('migrateAppsAutoUpdate', () => {
    it('backfills null autoUpdate fields and ensures indexes', async () => {
      legacyApps([]);

      await migrateAppsAutoUpdate(now);

      expect(mocks.updateMany).toHaveBeenNthCalledWith(
        1,
        { 'autoUpdate.scheduleGeneration': null },
        { $set: { 'autoUpdate.scheduleGeneration': 0 } }
      );
      expect(mocks.updateMany).toHaveBeenNthCalledWith(
        2,
        { 'autoUpdate.consecutiveFailures': null },
        { $set: { 'autoUpdate.consecutiveFailures': 0 } }
      );
      expect(mocks.updateMany).toHaveBeenNthCalledWith(
        3,
        { sourceType: 'git', 'autoUpdate.enabled': true, 'autoUpdate.nextRunAt': null },
        { $set: { 'autoUpdate.nextRunAt': now } }
      );
      expect(mocks.opCreateIndexes).toHaveBeenCalledTimes(1);
      expect(mocks.createIndexes).toHaveBeenCalledTimes(1);
    });

    it('infers gitDeployedSha from active releases or matching succeeded operation proofs', async () => {
      legacyApps([
        {
          _id: 'app-release',
          currentReleaseId: 'rel-1',
          releases: [{ id: 'rel-1', status: 'active', commitSha: 'sha-release' }],
          operations: [],
        },
        {
          _id: 'app-proof',
          currentReleaseId: 'rel-2',
          releases: [{ id: 'rel-2', status: 'active' }],
          operations: [{ releaseId: 'rel-2', status: 'succeeded', commitSha: 'sha-proof' }],
        },
        {
          _id: 'app-inactive',
          currentReleaseId: 'rel-3',
          releases: [{ id: 'rel-3', status: 'failed', commitSha: 'sha-bad' }],
          operations: [{ releaseId: 'rel-3', status: 'succeeded', commitSha: 'sha-ignored' }],
        },
      ]);

      await migrateAppsAutoUpdate(now);

      expect(mocks.update).toHaveBeenCalledTimes(2);
      expect(mocks.update).toHaveBeenNthCalledWith(
        1,
        { _id: 'app-release', currentReleaseId: 'rel-1', gitDeployedSha: null },
        { $set: { gitDeployedSha: 'sha-release' } }
      );
      expect(mocks.update).toHaveBeenNthCalledWith(
        2,
        { _id: 'app-proof', currentReleaseId: 'rel-2', gitDeployedSha: null },
        { $set: { gitDeployedSha: 'sha-proof' } }
      );
    });
  });
});
