/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCliScript,
  listCliScriptRuns,
  listCliScripts,
  stopCliScriptRun,
  updateCliScriptMetadata,
} from './script-runner';

const database = vi.hoisted(() => ({
  scripts: vi.fn(),
  runs: vi.fn(),
  getScript: vi.fn(),
  stop: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/models/ScriptRunner', () => ({
  ScriptRunnerScript: { find: database.scripts },
  ScriptRunnerRun: { find: database.runs },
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
});
