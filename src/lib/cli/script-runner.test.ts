/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RunQueueError } from '@/lib/script-runner/queue';
import {
  deleteCliScript,
  deleteCliScriptSchedule,
  getCliScript,
  getRunOutputPage,
  listCliScriptRuns,
  listCliScripts,
  rerunCliScriptRun,
  startCliScriptRun,
  stopCliScriptRun,
  updateCliScriptMetadata,
  updateCliScriptSchedule,
} from './script-runner';

const database = vi.hoisted(() => ({
  scripts: vi.fn(),
  runs: vi.fn(),
  getScript: vi.fn(),
  getRun: vi.fn(),
  stop: vi.fn(),
  enqueueRun: vi.fn(),
  applySchedule: vi.fn(),
  readOutput: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/models/ScriptRunner', () => ({
  ScriptRunnerScript: { find: database.scripts },
  ScriptRunnerRun: { find: database.runs, findOne: database.getRun },
}));
vi.mock('@/lib/script-runner/queue', () => ({
  enqueueRun: database.enqueueRun,
  RunQueueError: class RunQueueError extends Error {
    constructor(
      message: string,
      readonly status: number
    ) {
      super(message);
    }
  },
}));
vi.mock('@/lib/script-runner/schedules', () => ({
  applyScriptSchedule: database.applySchedule,
}));
vi.mock('@/lib/script-runner/output', () => ({
  readOutput: database.readOutput,
  MAX_OUTPUT_BYTES: 8 * 1024 * 1024,
}));
vi.mock('@/lib/script-runner/store', async (importOriginal) => {
  const store = await importOriginal<typeof import('@/lib/script-runner/store')>();
  return {
    ...store,
    runnerHost: 'local-runner',
    findScript: database.getScript,
    requestStop: database.stop,
  };
});

const firstId = 'c16587f2-d387-4a94-a773-2d44ebe53827';
const secondId = 'c16587f2-d387-4a94-a773-2d44ebe53828';
const stamp = new Date('2026-01-01T00:00:00.000Z');

function query(response: unknown) {
  return {
    select: vi.fn().mockReturnThis(),
    sort: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    maxTimeMS: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(response),
  };
}

describe('Script Runner CLI metadata', () => {
  beforeEach(() => vi.resetAllMocks());

  it('writes only script metadata and returns an acknowledgement', async () => {
    const maxTimeMS = vi.fn().mockResolvedValue({ matchedCount: 1 });
    const updateOne = vi.fn().mockReturnValue({ maxTimeMS });
    database.getScript.mockReturnValue({ updateOne });
    expect(await updateCliScriptMetadata({ id: firstId, folder: '' })).toEqual({
      id: firstId,
      updated: true,
    });
    expect(database.getScript).toHaveBeenCalledWith(firstId);
    expect(updateOne).toHaveBeenCalledWith({}, { $set: { folder: '' } });
  });

  it('returns stop status without script source or arguments', async () => {
    database.stop.mockResolvedValue({
      id: secondId,
      status: 'stopped',
      stopRequestedAt: stamp.toISOString(),
      args: ['private'],
    });
    expect(await stopCliScriptRun(secondId)).toEqual({
      id: secondId,
      status: 'stopped',
      stopRequestedAt: stamp.toISOString(),
    });
    expect(database.stop).toHaveBeenCalledWith(secondId);
  });

  it('selects metadata from the local runner and omits private script fields', async () => {
    const script = {
      _id: firstId,
      title: 'Health check',
      updatedAt: stamp,
      source: 'private',
      args: ['private'],
      cwd: '/private',
      environmentSeal: 'private',
      attachments: ['private'],
    };
    const lookup = query(script);
    database.getScript.mockReturnValue(lookup);
    expect(await getCliScript(firstId)).toEqual({
      id: firstId,
      title: 'Health check',
      updatedAt: stamp.toISOString(),
      folder: null,
      language: 'bash',
    });
    expect(lookup.select).toHaveBeenCalledWith('_id title folder language updatedAt');
    database.scripts.mockReturnValue(query([script]));
    await listCliScripts({ limit: 1, language: 'bash' });
    expect(database.scripts).toHaveBeenCalledWith({
      host: 'local-runner',
      language: { $in: ['bash', null] },
    });
  });

  it('preserves queued status and ties a run cursor to its filters', async () => {
    const run = {
      _id: secondId,
      scriptId: firstId,
      title: 'Health check',
      status: 'queued_linked',
      createdAt: stamp,
      message: 'private',
      linkedEnvironmentSeal: 'private',
    };
    const primary = query([run, { ...run, _id: firstId }]);
    database.runs.mockReturnValueOnce(primary);
    const options = { limit: 1, status: 'queued', scriptId: firstId } as const;
    const result = await listCliScriptRuns(options);
    expect(result.data).toEqual([
      {
        id: secondId,
        scriptId: firstId,
        title: 'Health check',
        status: 'queued',
        language: 'bash',
        createdAt: stamp.toISOString(),
        startedAt: null,
        finishedAt: null,
        exitCode: null,
        stopRequestedAt: null,
      },
    ]);
    expect(primary.limit).toHaveBeenCalledWith(2);
    expect(database.runs.mock.calls[0][0]).toEqual({
      host: 'local-runner',
      scriptId: firstId,
      status: { $in: ['queued', 'queued_linked', 'queued_python', 'queued_attachments'] },
    });
    const cursor = result.nextCursor ?? undefined;
    expect(cursor).toBeDefined();
    await expect(listCliScriptRuns({ ...options, status: 'failed', cursor })).rejects.toMatchObject(
      {
        code: 'INVALID_INPUT',
      }
    );
    database.runs.mockReturnValueOnce(query([]));
    expect(await listCliScriptRuns({ ...options, cursor })).toEqual({ data: [], nextCursor: null });
    expect(database.runs.mock.calls[1][0].$or).toEqual([
      { createdAt: { $lt: stamp } },
      { createdAt: stamp, _id: { $lt: secondId } },
    ]);
  });

  it('queues a saved script run with the CLI identity recorded', async () => {
    const run = {
      _id: firstId,
      scriptId: firstId,
      title: 'Health check',
      language: 'bash',
      cwd: '/tmp',
      attachmentCount: undefined,
      args: [],
      timeoutSeconds: 60,
      status: 'queued',
      pythonEnvironment: undefined,
      requestedBy: 'cli:Ops',
      createdAt: stamp,
    };
    database.enqueueRun.mockResolvedValue(run);
    await expect(startCliScriptRun({ tokenName: 'Ops' }, firstId)).resolves.toEqual({
      data: { run: expect.objectContaining({ id: firstId, status: 'queued' }) },
    });
    expect(database.enqueueRun).toHaveBeenCalledWith({ scriptId: firstId }, 'cli:Ops');
    await rerunCliScriptRun({ tokenName: 'Ops' }, secondId);
    expect(database.enqueueRun).toHaveBeenLastCalledWith({ rerunOf: secondId }, 'cli:Ops');
    await startCliScriptRun({}, firstId);
    expect(database.enqueueRun).toHaveBeenLastCalledWith({ scriptId: firstId }, 'cli:environment');
  });

  it.each([
    [503, 'TRANSPORT_ERROR'],
    [404, 'RECORD_NOT_FOUND'],
    [409, 'CONFLICT'],
    [422, 'INVALID_INPUT'],
  ] as const)('maps a %i run queue failure to %s', async (status, code) => {
    database.enqueueRun.mockRejectedValue(
      new RunQueueError('The script worker is offline.', status)
    );
    await expect(startCliScriptRun({}, firstId)).rejects.toMatchObject({ code });
  });

  it('maps an unexpected run queue failure to an internal error', async () => {
    database.enqueueRun.mockRejectedValue(new Error('boom'));
    await expect(rerunCliScriptRun({}, secondId)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
    });
  });

  it('deletes a saved script only when it exists', async () => {
    const deleted = { deleteOne: vi.fn().mockResolvedValue({ deletedCount: 1 }) };
    const missing = { deleteOne: vi.fn().mockResolvedValue({ deletedCount: 0 }) };
    database.getScript.mockReturnValueOnce(deleted).mockReturnValueOnce(missing);
    await expect(deleteCliScript(firstId)).resolves.toEqual({ id: firstId, deleted: true });
    await expect(deleteCliScript(firstId)).resolves.toBeNull();
    expect(deleted.deleteOne).toHaveBeenCalledExactlyOnceWith();
  });

  it('applies schedule changes with the CLI identity recorded', async () => {
    const timing = { intervalMinutes: 30 };
    database.applySchedule.mockResolvedValue({ scriptId: firstId, enabled: true, ...timing });
    await expect(
      updateCliScriptSchedule({ tokenName: 'Ops' }, firstId, timing, true)
    ).resolves.toEqual({ scriptId: firstId, enabled: true, intervalMinutes: 30 });
    expect(database.applySchedule).toHaveBeenCalledWith(firstId, timing, true, 'cli:Ops');
  });

  it('removes a schedule only when the script exists', async () => {
    const present = {
      updateOne: vi
        .fn()
        .mockReturnValue({ maxTimeMS: vi.fn().mockResolvedValue({ matchedCount: 1 }) }),
    };
    const missing = {
      updateOne: vi
        .fn()
        .mockReturnValue({ maxTimeMS: vi.fn().mockResolvedValue({ matchedCount: 0 }) }),
    };
    database.getScript.mockReturnValueOnce(present).mockReturnValueOnce(missing);
    await expect(deleteCliScriptSchedule(firstId)).resolves.toEqual({
      id: firstId,
      deleted: true,
    });
    await expect(deleteCliScriptSchedule(firstId)).resolves.toBeNull();
  });

  it('pages run output and reports truncation and the next cursor', async () => {
    database.getRun.mockReturnValue({
      maxTimeMS: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue({
        _id: firstId,
        status: 'succeeded',
        createdAt: stamp,
        outputTruncated: true,
        logsPurgedAt: null,
      }),
    });
    database.readOutput.mockResolvedValue({
      entries: [
        { time: '2026-01-01T00:00:00.000Z', stream: 'stdout', text: 'line one' },
        { time: '2026-01-01T00:00:01.000Z', stream: 'stderr', text: 'line two' },
      ],
      cursor: 4096,
      more: true,
    });
    await expect(getRunOutputPage(firstId)).resolves.toEqual({
      data: {
        id: firstId,
        status: 'succeeded',
        truncated: true,
        entries: [
          { time: '2026-01-01T00:00:00.000Z', stream: 'stdout', text: 'line one' },
          { time: '2026-01-01T00:00:01.000Z', stream: 'stderr', text: 'line two' },
        ],
      },
      nextCursor: 4096,
    });
    expect(database.readOutput).toHaveBeenCalledWith(expect.anything(), 0);
    database.readOutput.mockResolvedValue({ entries: [], cursor: 4096, more: false });
    await expect(getRunOutputPage(firstId, 4096)).resolves.toMatchObject({ nextCursor: null });
    expect(database.readOutput).toHaveBeenLastCalledWith(expect.anything(), 4096);
  });

  it('rejects output for a purged run and returns null for a missing run', async () => {
    database.getRun.mockReturnValueOnce({
      maxTimeMS: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue({
        _id: firstId,
        status: 'succeeded',
        createdAt: stamp,
        logsPurgedAt: stamp,
      }),
    });
    await expect(getRunOutputPage(firstId)).rejects.toMatchObject({
      code: 'RECORD_NOT_FOUND',
      message: 'These logs have expired.',
    });
    expect(database.readOutput).not.toHaveBeenCalled();
    database.getRun.mockReturnValueOnce({
      maxTimeMS: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(null),
    });
    await expect(getRunOutputPage(firstId)).resolves.toBeNull();
  });
});
