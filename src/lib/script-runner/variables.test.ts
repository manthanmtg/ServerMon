// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { EnvGroupRecord } from '@/models/ScriptRunner';

const mocks = vi.hoisted(() => ({
  delay: vi.fn<(ms: number) => Promise<void>>(),
  warn: vi.fn(),
  envGroupInit: vi.fn(),
  envGroupFind: vi.fn(),
  envGroupCreate: vi.fn(),
  scriptFind: vi.fn(),
  settingsUpdateOne: vi.fn(),
  variableFind: vi.fn(),
  findEnvGroup: vi.fn(),
  combineLaunchEnvironment: vi.fn(),
  openEnvironment: vi.fn(),
  openVariable: vi.fn(),
}));

vi.mock('node:timers/promises', () => ({
  setTimeout: mocks.delay,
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
  ScriptRunnerEnvGroup: {
    init: mocks.envGroupInit,
    find: mocks.envGroupFind,
    create: mocks.envGroupCreate,
  },
  ScriptRunnerScript: {
    find: mocks.scriptFind,
  },
  ScriptRunnerSettings: {
    updateOne: mocks.settingsUpdateOne,
  },
  ScriptRunnerVariable: {
    find: mocks.variableFind,
  },
}));

vi.mock('./environment', () => ({
  combineLaunchEnvironment: mocks.combineLaunchEnvironment,
  openEnvironment: mocks.openEnvironment,
  openVariable: mocks.openVariable,
}));

vi.mock('./store', () => ({
  runnerHost: 'host-a',
  findEnvGroup: mocks.findEnvGroup,
  envGroupResponse: (group: EnvGroupRecord) => ({
    id: group._id,
    name: group.name,
    variableIds: group.variableIds,
  }),
}));

import {
  LinkedVariableError,
  readLinkedEnvironment,
  saveEnvGroup,
  validateLinkedEnvironment,
  withLinkMutation,
} from './variables';

function chainLean<T>(value: T) {
  const chain = {
    select: vi.fn(() => chain),
    sort: vi.fn(() => chain),
    findOneAndUpdate: vi.fn(() => chain),
    lean: vi.fn(async () => value),
  };
  return chain;
}

describe('script-runner variables', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.delay.mockResolvedValue(undefined);
    mocks.envGroupInit.mockResolvedValue(undefined);
    mocks.settingsUpdateOne.mockResolvedValue({ matchedCount: 1 });
    mocks.envGroupFind.mockReturnValue(chainLean([]));
    mocks.scriptFind.mockReturnValue(chainLean([]));
    mocks.variableFind.mockReturnValue(chainLean([]));
    mocks.openVariable.mockImplementation((sealed: string) => `open:${sealed}`);
    mocks.openEnvironment.mockReturnValue([]);
    mocks.combineLaunchEnvironment.mockReturnValue({ env: [], linkedEnvKeys: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('LinkedVariableError', () => {
    it('stores the message and HTTP status', () => {
      const error = new LinkedVariableError('Unavailable', 422);
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe('Unavailable');
      expect(error.status).toBe(422);
    });
  });

  describe('readLinkedEnvironment', () => {
    it('returns an empty list without querying when no links are provided', async () => {
      await expect(readLinkedEnvironment({})).resolves.toEqual([]);
      await expect(readLinkedEnvironment({ envVarIds: [], envGroupIds: [] })).resolves.toEqual([]);
      expect(mocks.envGroupFind).not.toHaveBeenCalled();
      expect(mocks.variableFind).not.toHaveBeenCalled();
    });

    it('resolves deduplicated variables across direct links and groups', async () => {
      mocks.envGroupFind.mockReturnValue(
        chainLean([
          { _id: 'g1', variableIds: ['v1', 'v2'] },
          { _id: 'g2', variableIds: ['v2', 'v3'] },
        ])
      );
      mocks.variableFind.mockReturnValue(
        chainLean([
          { _id: 'v1', key: 'API_KEY', valueSeal: 's1' },
          { _id: 'v2', key: 'HOST', valueSeal: 's2' },
          { _id: 'v3', key: 'PORT', valueSeal: 's3' },
        ])
      );

      const env = await readLinkedEnvironment({ envVarIds: ['v1'], envGroupIds: ['g1', 'g2'] });

      expect(mocks.envGroupFind).toHaveBeenCalledWith({
        host: 'host-a',
        _id: { $in: ['g1', 'g2'] },
      });
      expect(mocks.variableFind).toHaveBeenCalledWith({
        host: 'host-a',
        _id: { $in: ['v1', 'v2', 'v3'] },
      });
      expect(env).toEqual([
        { key: 'API_KEY', value: 'open:s1' },
        { key: 'HOST', value: 'open:s2' },
        { key: 'PORT', value: 'open:s3' },
      ]);
    });

    it('throws 422 when a linked variable group is missing', async () => {
      mocks.envGroupFind.mockReturnValue(chainLean([{ _id: 'g1', variableIds: ['v1'] }]));

      await expect(
        readLinkedEnvironment({ envGroupIds: ['g1', 'g-missing'] })
      ).rejects.toMatchObject({
        name: 'Error',
        message: 'A linked environment variable group is unavailable.',
        status: 422,
      });
      expect(mocks.variableFind).not.toHaveBeenCalled();
    });

    it('throws 422 when a linked environment variable is missing', async () => {
      mocks.variableFind.mockReturnValue(
        chainLean([{ _id: 'v1', key: 'API_KEY', valueSeal: 's1' }])
      );

      await expect(readLinkedEnvironment({ envVarIds: ['v1', 'v-missing'] })).rejects.toMatchObject(
        {
          message: 'A linked environment variable is unavailable.',
          status: 422,
        }
      );
    });
  });

  describe('validateLinkedEnvironment', () => {
    it('does nothing when no linked variables or groups are configured', async () => {
      await validateLinkedEnvironment({}, [{ key: 'FOO', value: 'bar' }]);
      expect(mocks.envGroupFind).not.toHaveBeenCalled();
      expect(mocks.variableFind).not.toHaveBeenCalled();
      expect(mocks.combineLaunchEnvironment).not.toHaveBeenCalled();
    });

    it('combines resolved linked variables with editable variables', async () => {
      const editable = [{ key: 'LOCAL', value: '1' }];
      mocks.variableFind.mockReturnValue(
        chainLean([{ _id: 'v1', key: 'TOKEN', valueSeal: 'secret' }])
      );

      await validateLinkedEnvironment({ envVarIds: ['v1'] }, editable);

      expect(mocks.combineLaunchEnvironment).toHaveBeenCalledWith(
        [{ key: 'TOKEN', value: 'open:secret' }],
        editable
      );
    });

    it('propagates validation errors when combined environment exceeds limits', async () => {
      mocks.variableFind.mockReturnValue(
        chainLean([{ _id: 'v1', key: 'TOKEN', valueSeal: 'secret' }])
      );
      const zodError = new z.ZodError([]);
      mocks.combineLaunchEnvironment.mockImplementation(() => {
        throw zodError;
      });

      await expect(validateLinkedEnvironment({ envVarIds: ['v1'] }, [])).rejects.toBe(zodError);
    });
  });

  describe('saveEnvGroup', () => {
    it('creates a new variable group with a lowercase nameKey', async () => {
      mocks.variableFind.mockReturnValue(
        chainLean([{ _id: 'v1', key: 'TOKEN', valueSeal: 'secret' }])
      );
      mocks.envGroupCreate.mockResolvedValue({
        _id: 'g-new',
        name: 'Prod Secrets',
        variableIds: ['v1'],
      });

      const saved = await saveEnvGroup({ name: 'Prod Secrets', variableIds: ['v1'] });

      expect(mocks.envGroupInit).toHaveBeenCalledTimes(1);
      expect(mocks.scriptFind).not.toHaveBeenCalled();
      expect(mocks.envGroupCreate).toHaveBeenCalledWith({
        _id: expect.any(String),
        host: 'host-a',
        name: 'Prod Secrets',
        nameKey: 'prod secrets',
        variableIds: ['v1'],
      });
      expect(saved).toEqual({ id: 'g-new', name: 'Prod Secrets', variableIds: ['v1'] });
    });

    it('throws 404 when updating a group that does not exist', async () => {
      mocks.findEnvGroup.mockReturnValue(chainLean(null));

      await expect(
        saveEnvGroup({ name: 'Missing', variableIds: [] }, 'g-404')
      ).rejects.toMatchObject({
        message: 'Variable group not found.',
        status: 404,
      });
      expect(mocks.findEnvGroup).toHaveBeenCalledWith('g-404');
    });

    it('skips member validation when updating a group with the same members in another order', async () => {
      const lookup = chainLean({ variableIds: ['v1', 'v2'] });
      const update = chainLean({ _id: 'g1', name: 'Renamed', variableIds: ['v2', 'v1'] });
      mocks.findEnvGroup.mockReturnValueOnce(lookup).mockReturnValueOnce(update);

      const saved = await saveEnvGroup({ name: 'Renamed', variableIds: ['v2', 'v1'] }, 'g1');

      expect(mocks.scriptFind).not.toHaveBeenCalled();
      expect(mocks.variableFind).not.toHaveBeenCalled();
      expect(update.findOneAndUpdate).toHaveBeenCalledWith(
        {},
        { $set: { name: 'Renamed', nameKey: 'renamed', variableIds: ['v2', 'v1'] } },
        { returnDocument: 'after' }
      );
      expect(saved).toEqual({ id: 'g1', name: 'Renamed', variableIds: ['v2', 'v1'] });
    });

    it('validates dependent scripts including other linked groups when members change', async () => {
      const lookup = chainLean({ variableIds: ['v1'] });
      const update = chainLean({ _id: 'g1', name: 'Core', variableIds: ['v1', 'v2'] });
      mocks.findEnvGroup.mockReturnValueOnce(lookup).mockReturnValueOnce(update);
      mocks.scriptFind.mockReturnValue(
        chainLean([
          {
            title: 'Deploy',
            envVarIds: ['v3'],
            envGroupIds: ['g1', 'g2'],
            environmentSeal: 'sealed-script-env',
          },
        ])
      );
      mocks.envGroupFind.mockReturnValue(chainLean([{ _id: 'g2', variableIds: ['v4'] }]));
      mocks.variableFind.mockReturnValue(
        chainLean([
          { _id: 'v1', key: 'A', valueSeal: '1' },
          { _id: 'v2', key: 'B', valueSeal: '2' },
          { _id: 'v3', key: 'C', valueSeal: '3' },
          { _id: 'v4', key: 'D', valueSeal: '4' },
        ])
      );
      mocks.openEnvironment.mockReturnValue([{ key: 'SCRIPT', value: 'local' }]);

      await saveEnvGroup({ name: 'Core', variableIds: ['v1', 'v2'] }, 'g1');

      expect(mocks.envGroupFind).toHaveBeenCalledWith({ host: 'host-a', _id: { $in: ['g2'] } });
      expect(mocks.combineLaunchEnvironment).toHaveBeenCalledWith(
        [
          { key: 'C', value: 'open:3' },
          { key: 'A', value: 'open:1' },
          { key: 'B', value: 'open:2' },
          { key: 'D', value: 'open:4' },
        ],
        [{ key: 'SCRIPT', value: 'local' }]
      );
    });

    it('throws 422 naming the affected script when a member change exceeds environment limits', async () => {
      mocks.findEnvGroup.mockReturnValueOnce(chainLean({ variableIds: ['v1'] }));
      mocks.scriptFind.mockReturnValue(
        chainLean([
          {
            title: 'Nightly Backup',
            envVarIds: [],
            envGroupIds: ['g1'],
            environmentSeal: 'seal',
          },
        ])
      );
      mocks.variableFind.mockReturnValue(
        chainLean([
          { _id: 'v1', key: 'A', valueSeal: '1' },
          { _id: 'v2', key: 'B', valueSeal: '2' },
        ])
      );
      mocks.combineLaunchEnvironment.mockImplementation(() => {
        throw new z.ZodError([]);
      });

      await expect(
        saveEnvGroup({ name: 'Core', variableIds: ['v1', 'v2'] }, 'g1')
      ).rejects.toMatchObject({
        message: 'The group change would exceed the environment limits for “Nightly Backup”.',
        status: 422,
      });
    });

    it('rethrows non-Zod errors thrown while validating dependent scripts', async () => {
      const boom = new Error('Key unavailable');
      mocks.findEnvGroup.mockReturnValueOnce(chainLean({ variableIds: ['v1'] }));
      mocks.scriptFind.mockReturnValue(
        chainLean([{ title: 'Backup', envVarIds: [], envGroupIds: ['g1'], environmentSeal: null }])
      );
      mocks.variableFind.mockReturnValue(chainLean([{ _id: 'v1', key: 'A', valueSeal: '1' }]));
      mocks.combineLaunchEnvironment.mockImplementation(() => {
        throw boom;
      });

      await expect(saveEnvGroup({ name: 'Core', variableIds: [] }, 'g1')).rejects.toBe(boom);
    });

    it('throws 409 on duplicate group name errors', async () => {
      mocks.envGroupCreate.mockRejectedValue({ code: 11000 });

      await expect(saveEnvGroup({ name: 'Duplicate', variableIds: [] })).rejects.toMatchObject({
        message: 'A variable group with this name already exists.',
        status: 409,
      });
    });

    it('throws 404 if the group disappears before findOneAndUpdate completes', async () => {
      mocks.findEnvGroup
        .mockReturnValueOnce(chainLean({ variableIds: [] }))
        .mockReturnValueOnce(chainLean(null));

      await expect(saveEnvGroup({ name: 'Gone', variableIds: [] }, 'g1')).rejects.toMatchObject({
        message: 'Variable group not found.',
        status: 404,
      });
    });

    it('rethrows unexpected persistence errors unchanged', async () => {
      const error = new Error('Connection reset');
      mocks.envGroupCreate.mockRejectedValue(error);

      await expect(saveEnvGroup({ name: 'Err', variableIds: [] })).rejects.toBe(error);
    });
  });

  describe('withLinkMutation', () => {
    it('upserts settings, acquires the lock, returns the result, and releases the lock', async () => {
      const result = await withLinkMutation(async () => 'ok');

      expect(result).toBe('ok');
      expect(mocks.settingsUpdateOne).toHaveBeenCalledTimes(3);
      expect(mocks.settingsUpdateOne).toHaveBeenNthCalledWith(
        1,
        { _id: 'host-a' },
        { $setOnInsert: { _id: 'host-a' } },
        { upsert: true }
      );
      const lockCall = mocks.settingsUpdateOne.mock.calls[1];
      const lockId = lockCall[1].$set.linkMutationId;
      expect(lockCall[0]).toEqual({
        _id: 'host-a',
        $or: [{ linkMutationUntil: null }, { linkMutationUntil: { $lte: expect.any(Date) } }],
      });
      expect(mocks.settingsUpdateOne).toHaveBeenNthCalledWith(
        3,
        { _id: 'host-a', linkMutationId: lockId },
        { $unset: { linkMutationId: 1, linkMutationUntil: 1 } }
      );
    });

    it('releases the lock and rethrows when the action fails', async () => {
      const failure = new Error('action failed');

      await expect(
        withLinkMutation(async () => {
          throw failure;
        })
      ).rejects.toBe(failure);
      expect(mocks.settingsUpdateOne).toHaveBeenCalledTimes(3);
      expect(mocks.settingsUpdateOne.mock.calls[2][1]).toEqual({
        $unset: { linkMutationId: 1, linkMutationUntil: 1 },
      });
    });

    it('logs a warning and still returns the action result if releasing the lock fails', async () => {
      const releaseError = new Error('release failed');
      mocks.settingsUpdateOne
        .mockResolvedValueOnce({ matchedCount: 1 })
        .mockResolvedValueOnce({ matchedCount: 1 })
        .mockRejectedValueOnce(releaseError);

      await expect(withLinkMutation(async () => 'done')).resolves.toBe('done');
      expect(mocks.warn).toHaveBeenCalledWith(
        'Could not release the script link lock',
        releaseError
      );
    });

    it('retries after a short delay when the lock is busy and succeeds once free', async () => {
      let now = 1_000;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      mocks.delay.mockImplementation(async (ms) => {
        now += ms;
      });
      mocks.settingsUpdateOne
        .mockResolvedValueOnce({ matchedCount: 1 })
        .mockResolvedValueOnce({ matchedCount: 0 })
        .mockResolvedValueOnce({ matchedCount: 1 })
        .mockResolvedValueOnce({ matchedCount: 1 });

      await expect(withLinkMutation(async () => 'retried')).resolves.toBe('retried');
      expect(mocks.delay).toHaveBeenCalledWith(35);
    });

    it('throws 409 when the lock remains unavailable past the deadline', async () => {
      let now = 10_000;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      mocks.delay.mockImplementation(async (ms) => {
        now += ms;
      });
      mocks.settingsUpdateOne
        .mockResolvedValueOnce({ matchedCount: 1 })
        .mockResolvedValue({ matchedCount: 0 });

      await expect(withLinkMutation(async () => 'never')).rejects.toMatchObject({
        message: 'Another script or variable is being updated. Try again.',
        status: 409,
      });
      expect(mocks.delay).toHaveBeenCalled();
    });
  });
});
