// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  stat: vi.fn<(path: string) => Promise<{ size: number }>>(),
  scriptFind: vi.fn(),
  runFind: vi.fn(),
  outputPath: vi.fn((id: string) => `/var/lib/servermon/script-runner/${id}.ndjson`),
}));

vi.mock('node:fs/promises', () => ({
  stat: mocks.stat,
}));

vi.mock('@/models/ScriptRunner', () => ({
  ScriptRunnerScript: {
    find: mocks.scriptFind,
  },
  ScriptRunnerRun: {
    find: mocks.runFind,
  },
}));

vi.mock('./store', () => ({
  ACTIVE_STATUSES: ['queued', 'queued_linked', 'queued_python', 'queued_attachments', 'running'],
  runnerHost: 'host-a',
  outputPath: mocks.outputPath,
}));

import { scriptStorageUsage } from './storage';

function chainLean<T>(value: T) {
  const chain = {
    select: vi.fn(() => chain),
    lean: vi.fn(async () => value),
  };
  return chain;
}

function errno(code: string) {
  return Object.assign(new Error(`fs error: ${code}`), { code });
}

describe('scriptStorageUsage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stat.mockResolvedValue({ size: 0 });
    mocks.scriptFind.mockReturnValue(chainLean([]));
    mocks.runFind.mockReturnValue(chainLean([]));
  });

  it('queries host-scoped scripts and inactive runs and returns empty array when none exist', async () => {
    const scriptQuery = chainLean([]);
    const runQuery = chainLean([]);
    mocks.scriptFind.mockReturnValue(scriptQuery);
    mocks.runFind.mockReturnValue(runQuery);

    const result = await scriptStorageUsage();

    expect(result).toEqual([]);
    expect(mocks.scriptFind).toHaveBeenCalledWith({ host: 'host-a' });
    expect(scriptQuery.select).toHaveBeenCalledWith('title retention');
    expect(mocks.runFind).toHaveBeenCalledWith({
      host: 'host-a',
      status: {
        $nin: ['queued', 'queued_linked', 'queued_python', 'queued_attachments', 'running'],
      },
    });
    expect(runQuery.select).toHaveBeenCalledWith('scriptId logsPurgedAt');
    expect(mocks.stat).not.toHaveBeenCalled();
  });

  it('aggregates per-script retained runs and log bytes while preserving retention', async () => {
    const retention = { logRetentionDays: 7, historyRetentionDays: 14, maxHistoryRuns: 20 };
    mocks.scriptFind.mockReturnValue(
      chainLean([
        { _id: 'script-a', title: 'Alpha', retention },
        { _id: 'script-b', title: 'Beta', retention: undefined },
      ])
    );
    mocks.runFind.mockReturnValue(
      chainLean([
        { _id: 'run-1', scriptId: 'script-a', logsPurgedAt: null },
        { _id: 'run-2', scriptId: 'script-a', logsPurgedAt: null },
        { _id: 'run-3', scriptId: 'script-b', logsPurgedAt: null },
      ])
    );
    const sizes: Record<string, number> = {
      '/var/lib/servermon/script-runner/run-1.ndjson': 120,
      '/var/lib/servermon/script-runner/run-2.ndjson': 380,
      '/var/lib/servermon/script-runner/run-3.ndjson': 100,
    };
    mocks.stat.mockImplementation(async (path) => ({ size: sizes[path] ?? 0 }));

    const result = await scriptStorageUsage();

    expect(result).toEqual([
      {
        scriptId: 'script-a',
        title: 'Alpha',
        retainedRuns: 2,
        logBytes: 500,
        retention,
      },
      {
        scriptId: 'script-b',
        title: 'Beta',
        retainedRuns: 1,
        logBytes: 100,
        retention: undefined,
      },
    ]);
    expect(mocks.outputPath).toHaveBeenCalledTimes(3);
  });

  it('groups ad hoc and deleted-script runs into a single fallback row', async () => {
    mocks.scriptFind.mockReturnValue(chainLean([{ _id: 'script-a', title: 'Alpha' }]));
    mocks.runFind.mockReturnValue(
      chainLean([
        { _id: 'run-ad-hoc', scriptId: null, logsPurgedAt: null },
        { _id: 'run-deleted', scriptId: 'missing-script', logsPurgedAt: null },
      ])
    );
    mocks.stat.mockImplementation(async (path) => ({
      size: path.includes('run-ad-hoc') ? 40 : 60,
    }));

    const result = await scriptStorageUsage();

    expect(result).toEqual([
      {
        scriptId: null,
        title: 'Ad hoc and deleted scripts',
        retainedRuns: 2,
        logBytes: 100,
      },
      {
        scriptId: 'script-a',
        title: 'Alpha',
        retainedRuns: 0,
        logBytes: 0,
        retention: undefined,
      },
    ]);
  });

  it('skips stat for purged logs and treats ENOENT as zero bytes', async () => {
    mocks.scriptFind.mockReturnValue(chainLean([{ _id: 'script-a', title: 'Alpha' }]));
    mocks.runFind.mockReturnValue(
      chainLean([
        { _id: 'run-purged', scriptId: 'script-a', logsPurgedAt: new Date('2026-12-01T00:00:00Z') },
        { _id: 'run-missing', scriptId: 'script-a', logsPurgedAt: null },
        { _id: 'run-present', scriptId: 'script-a', logsPurgedAt: null },
      ])
    );
    mocks.stat.mockImplementation(async (path) => {
      if (path.includes('run-missing')) throw errno('ENOENT');
      return { size: 256 };
    });

    const result = await scriptStorageUsage();

    expect(result).toEqual([
      {
        scriptId: 'script-a',
        title: 'Alpha',
        retainedRuns: 3,
        logBytes: 256,
        retention: undefined,
      },
    ]);
    expect(mocks.outputPath).not.toHaveBeenCalledWith('run-purged');
    expect(mocks.stat).toHaveBeenCalledTimes(2);
  });

  it('rethrows unexpected filesystem errors from stat', async () => {
    mocks.runFind.mockReturnValue(
      chainLean([{ _id: 'run-denied', scriptId: null, logsPurgedAt: null }])
    );
    mocks.stat.mockRejectedValue(errno('EACCES'));

    await expect(scriptStorageUsage()).rejects.toThrow('fs error: EACCES');
  });

  it('sorts by logBytes desc, then retainedRuns desc, then title asc', async () => {
    mocks.scriptFind.mockReturnValue(
      chainLean([
        { _id: 's-zeta', title: 'Zeta' },
        { _id: 's-alpha', title: 'Alpha' },
        { _id: 's-more-runs', title: 'More Runs' },
        { _id: 's-biggest', title: 'Biggest' },
      ])
    );
    mocks.runFind.mockReturnValue(
      chainLean([
        { _id: 'r1', scriptId: 's-zeta', logsPurgedAt: null },
        { _id: 'r2', scriptId: 's-alpha', logsPurgedAt: null },
        { _id: 'r3', scriptId: 's-more-runs', logsPurgedAt: null },
        { _id: 'r4', scriptId: 's-more-runs', logsPurgedAt: null },
        { _id: 'r5', scriptId: 's-biggest', logsPurgedAt: null },
      ])
    );
    mocks.stat.mockImplementation(async (path) => {
      if (path.includes('r5')) return { size: 500 };
      if (path.includes('r3') || path.includes('r4')) return { size: 50 };
      return { size: 100 };
    });

    const result = await scriptStorageUsage();

    expect(result.map((row) => row.title)).toEqual(['Biggest', 'More Runs', 'Alpha', 'Zeta']);
  });

  it('aggregates across multiple batches when there are more than 32 runs', async () => {
    mocks.scriptFind.mockReturnValue(chainLean([{ _id: 'script-a', title: 'Batch Script' }]));
    const runs = Array.from({ length: 40 }, (_, index) => ({
      _id: `run-${index}`,
      scriptId: 'script-a',
      logsPurgedAt: null,
    }));
    mocks.runFind.mockReturnValue(chainLean(runs));
    mocks.stat.mockResolvedValue({ size: 10 });

    const result = await scriptStorageUsage();

    expect(result).toEqual([
      {
        scriptId: 'script-a',
        title: 'Batch Script',
        retainedRuns: 40,
        logBytes: 400,
        retention: undefined,
      },
    ]);
    expect(mocks.stat).toHaveBeenCalledTimes(40);
  });
});
