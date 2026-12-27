// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rm: vi.fn<(path: string, options: { force: boolean }) => Promise<void>>(),
  warn: vi.fn(),
  runFind: vi.fn(),
  runFindOne: vi.fn(),
  scriptFind: vi.fn(),
  settingsUpdateOne: vi.fn(),
  findRun: vi.fn(),
  runnerSettings: vi.fn(),
  outputPath: vi.fn((id: string) => `/var/lib/servermon/script-runner/${id}.ndjson`),
  resultPath: vi.fn((id: string) => `/var/lib/servermon/script-runner/${id}.result.json`),
}));

vi.mock('node:fs/promises', () => ({
  rm: mocks.rm,
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    warn: mocks.warn,
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

vi.mock('@/models/ScriptRunner', () => ({
  ScriptRunnerRun: {
    find: mocks.runFind,
    findOne: mocks.runFindOne,
  },
  ScriptRunnerScript: {
    find: mocks.scriptFind,
  },
  ScriptRunnerSettings: {
    updateOne: mocks.settingsUpdateOne,
  },
}));

vi.mock('./store', () => ({
  ACTIVE_STATUSES: ['queued', 'queued_linked', 'queued_python', 'queued_attachments', 'running'],
  runnerHost: 'host-a',
  runnerSettings: mocks.runnerSettings,
  runnerDefaults: (settings?: {
    historyRetentionDays?: number;
    maxHistoryRuns?: number;
    logRetentionDays?: number;
  }) => ({
    defaultWorkingDirectory: '/tmp',
    defaultTimeoutSeconds: 60,
    maxConcurrentRuns: 2,
    logRetentionDays: settings?.logRetentionDays ?? 14,
    historyRetentionDays: settings?.historyRetentionDays ?? 30,
    maxHistoryRuns: settings?.maxHistoryRuns ?? 100,
  }),
  findRun: mocks.findRun,
  outputPath: mocks.outputPath,
  resultPath: mocks.resultPath,
}));

import { pruneRuns } from './retention';

const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);

function chainLean<T>(value: T) {
  const chain = {
    sort: vi.fn(() => chain),
    skip: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    select: vi.fn(() => chain),
    lean: vi.fn(async () => value),
  };
  return chain;
}

describe('pruneRuns', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rm.mockResolvedValue(undefined);
    mocks.settingsUpdateOne.mockResolvedValue({ modifiedCount: 1 });
    mocks.runnerSettings.mockResolvedValue(null);
    mocks.scriptFind.mockReturnValue(chainLean([]));
    mocks.runFindOne.mockReturnValue(chainLean(null));
    mocks.runFind.mockReturnValue(chainLean([]));
  });

  it('prunes expired global history and logs using default retention windows', async () => {
    const deleteOne = vi.fn().mockResolvedValue({ deletedCount: 1 });
    const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    mocks.findRun.mockReturnValue({ deleteOne, updateOne });

    mocks.runFind
      .mockReturnValueOnce(chainLean([{ _id: 'run-old' }]))
      .mockReturnValueOnce(chainLean([{ _id: 'run-log-expired' }]));

    const hasBacklog = await pruneRuns(NOW);

    expect(hasBacklog).toBe(false);
    expect(mocks.rm).toHaveBeenCalledWith('/var/lib/servermon/script-runner/run-old.ndjson', {
      force: true,
    });
    expect(mocks.rm).toHaveBeenCalledWith('/var/lib/servermon/script-runner/run-old.result.json', {
      force: true,
    });
    expect(mocks.rm).toHaveBeenCalledWith(
      '/var/lib/servermon/script-runner/run-old.result.json.tmp',
      { force: true }
    );
    expect(deleteOne).toHaveBeenCalledWith({
      status: {
        $nin: ['queued', 'queued_linked', 'queued_python', 'queued_attachments', 'running'],
      },
    });
    expect(mocks.settingsUpdateOne).not.toHaveBeenCalled();

    expect(mocks.runFind).toHaveBeenNthCalledWith(1, {
      host: 'host-a',
      status: {
        $nin: ['queued', 'queued_linked', 'queued_python', 'queued_attachments', 'running'],
      },
      $or: [{ createdAt: { $lte: new Date(NOW - 30 * DAY_MS) } }],
    });
    expect(mocks.runFind).toHaveBeenNthCalledWith(2, {
      host: 'host-a',
      status: {
        $nin: ['queued', 'queued_linked', 'queued_python', 'queued_attachments', 'running'],
      },
      logsPurgedAt: null,
      $or: [{ finishedAt: { $lte: new Date(NOW - 14 * DAY_MS) } }],
    });
    expect(updateOne).toHaveBeenCalledWith(
      { logsPurgedAt: null },
      { $set: { logsPurgedAt: new Date(NOW) } }
    );
  });

  it('applies stricter per-script retention rules and increments historyPruneVersion', async () => {
    const overflowCreatedAt = new Date(NOW - 5 * DAY_MS);
    const deleteOne = vi.fn().mockResolvedValue({ deletedCount: 1 });
    mocks.findRun.mockReturnValue({ deleteOne, updateOne: vi.fn() });

    mocks.runnerSettings.mockResolvedValue({
      historyRetentionDays: 30,
      maxHistoryRuns: 100,
      logRetentionDays: 14,
    });
    mocks.scriptFind.mockReturnValue(
      chainLean([
        { _id: 'script-null', retention: undefined },
        {
          _id: 'script-looser',
          retention: { historyRetentionDays: 60, maxHistoryRuns: 200, logRetentionDays: 30 },
        },
        {
          _id: 'script-strict',
          retention: { historyRetentionDays: 7, maxHistoryRuns: 10, logRetentionDays: 3 },
        },
      ])
    );

    // First findOne is per-script overflow, second is global overflow.
    mocks.runFindOne
      .mockReturnValueOnce(chainLean({ _id: 'overflow-1', createdAt: overflowCreatedAt }))
      .mockReturnValueOnce(chainLean(null));

    // Order: per-script history, global history, expired logs.
    mocks.runFind
      .mockReturnValueOnce(chainLean([{ _id: 'run-script-1' }]))
      .mockReturnValueOnce(chainLean([]))
      .mockReturnValueOnce(chainLean([]));

    const hasBacklog = await pruneRuns(NOW);

    expect(hasBacklog).toBe(false);
    expect(mocks.runFind).toHaveBeenNthCalledWith(1, {
      host: 'host-a',
      status: {
        $nin: ['queued', 'queued_linked', 'queued_python', 'queued_attachments', 'running'],
      },
      $or: [
        { scriptId: 'script-strict', createdAt: { $lte: new Date(NOW - 7 * DAY_MS) } },
        { scriptId: 'script-strict', createdAt: { $lt: overflowCreatedAt } },
        {
          scriptId: 'script-strict',
          createdAt: overflowCreatedAt,
          _id: { $lte: 'overflow-1' },
        },
      ],
    });
    expect(mocks.runFind).toHaveBeenNthCalledWith(3, {
      host: 'host-a',
      status: {
        $nin: ['queued', 'queued_linked', 'queued_python', 'queued_attachments', 'running'],
      },
      logsPurgedAt: null,
      $or: [
        { finishedAt: { $lte: new Date(NOW - 14 * DAY_MS) } },
        { scriptId: 'script-strict', finishedAt: { $lte: new Date(NOW - 3 * DAY_MS) } },
      ],
    });
    expect(mocks.settingsUpdateOne).toHaveBeenCalledWith(
      { _id: 'host-a' },
      { $inc: { historyPruneVersion: 1 } },
      { upsert: true }
    );
  });

  it('skips global overflow query when per-script pruning leaves a full-batch backlog', async () => {
    const deleteOne = vi.fn().mockResolvedValue({ deletedCount: 1 });
    mocks.findRun.mockReturnValue({ deleteOne, updateOne: vi.fn() });
    mocks.scriptFind.mockReturnValue(
      chainLean([{ _id: 'script-strict', retention: { historyRetentionDays: 5 } }])
    );

    const fullBatch = Array.from({ length: 250 }, (_, index) => ({ _id: `run-${index}` }));
    mocks.runFind
      .mockReturnValueOnce(chainLean(fullBatch))
      .mockReturnValueOnce(chainLean([]))
      .mockReturnValueOnce(chainLean([]));

    const hasBacklog = await pruneRuns(NOW);

    expect(hasBacklog).toBe(true);
    expect(mocks.runFindOne).not.toHaveBeenCalled();
    expect(mocks.settingsUpdateOne).toHaveBeenCalledTimes(1);
  });

  it('keeps database records intact and warns when removing run files fails', async () => {
    const fileError = new Error('permission denied');
    const deleteOne = vi.fn().mockResolvedValue({ deletedCount: 1 });
    const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    mocks.findRun.mockReturnValue({ deleteOne, updateOne });
    mocks.scriptFind.mockReturnValue(
      chainLean([{ _id: 'script-strict', retention: { historyRetentionDays: 5 } }])
    );

    mocks.rm
      .mockRejectedValueOnce(fileError)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(fileError);

    mocks.runFind
      .mockReturnValueOnce(chainLean([{ _id: 'run-fail-history' }]))
      .mockReturnValueOnce(chainLean([]))
      .mockReturnValueOnce(chainLean([{ _id: 'run-fail-log' }]));

    const hasBacklog = await pruneRuns(NOW);

    expect(hasBacklog).toBe(false);
    expect(deleteOne).not.toHaveBeenCalled();
    expect(updateOne).not.toHaveBeenCalled();
    expect(mocks.settingsUpdateOne).not.toHaveBeenCalled();
    expect(mocks.warn).toHaveBeenCalledWith('Could not prune script run history', {
      id: 'run-fail-history',
      error: fileError,
    });
    expect(mocks.warn).toHaveBeenCalledWith('Could not prune script run logs', {
      id: 'run-fail-log',
      error: fileError,
    });
  });

  it('reports backlog when expired log purging hits the batch limit', async () => {
    const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    mocks.findRun.mockReturnValue({ deleteOne: vi.fn(), updateOne });
    const fullLogBatch = Array.from({ length: 250 }, (_, index) => ({ _id: `log-${index}` }));

    mocks.runFind.mockReturnValueOnce(chainLean([])).mockReturnValueOnce(chainLean(fullLogBatch));

    const hasBacklog = await pruneRuns(NOW);

    expect(hasBacklog).toBe(true);
    expect(updateOne).toHaveBeenCalledTimes(250);
  });
});
