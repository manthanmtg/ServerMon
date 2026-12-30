/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const findOneMock = vi.hoisted(() => vi.fn());
const findMock = vi.hoisted(() => vi.fn());

vi.mock('@/models/PythonEnvironment', () => ({
  PythonEnvironment: {
    findOne: findOneMock,
    find: findMock,
  },
}));

import {
  listReadyPythonEnvironments,
  PythonEnvironmentError,
  pythonEnvironmentHost,
  resolvePythonRevision,
} from './references';
import { PythonEnvironmentError as RequirementsError } from './requirements';

function mockFindOneResult(result: unknown) {
  const lean = vi.fn().mockResolvedValue(result);
  const select = vi.fn().mockReturnValue({ lean });
  findOneMock.mockReturnValue({ select });
  return { select, lean };
}

function mockFindResult(result: unknown) {
  const lean = vi.fn().mockResolvedValue(result);
  const sort = vi.fn().mockReturnValue({ lean });
  const select = vi.fn().mockReturnValue({ sort });
  findMock.mockReturnValue({ select });
  return { select, sort, lean };
}

describe('python environment references', () => {
  beforeEach(() => {
    findOneMock.mockReset();
    findMock.mockReset();
  });

  it('re-exports PythonEnvironmentError from requirements', () => {
    expect(PythonEnvironmentError).toBe(RequirementsError);
  });

  describe('resolvePythonRevision', () => {
    it('resolves the active ready revision when revisionId is omitted', async () => {
      const { select, lean } = mockFindOneResult({
        name: 'data-pipeline',
        activeRevisionId: 'rev-2',
        revisions: [
          { id: 'rev-1', stage: 'ready', pythonVersion: '3.11.8' },
          { id: 'rev-2', stage: 'ready', pythonVersion: '3.12.4' },
        ],
      });

      const selection = await resolvePythonRevision('env-1');

      expect(selection).toEqual({
        environmentId: 'env-1',
        revisionId: 'rev-2',
        name: 'data-pipeline',
        pythonVersion: '3.12.4',
      });
      expect(findOneMock).toHaveBeenCalledWith({
        host: pythonEnvironmentHost,
        _id: 'env-1',
        deleting: { $ne: true },
      });
      expect(select).toHaveBeenCalledWith(
        'name activeRevisionId revisions.id revisions.stage revisions.pythonVersion'
      );
      expect(lean).toHaveBeenCalledTimes(1);
    });

    it('resolves an explicit ready revision even when it is not active', async () => {
      mockFindOneResult({
        name: 'analytics',
        activeRevisionId: 'rev-2',
        revisions: [
          { id: 'rev-1', stage: 'ready', pythonVersion: '3.11.8' },
          { id: 'rev-2', stage: 'ready', pythonVersion: '3.12.4' },
        ],
      });

      await expect(resolvePythonRevision('env-1', 'rev-1')).resolves.toEqual({
        environmentId: 'env-1',
        revisionId: 'rev-1',
        name: 'analytics',
        pythonVersion: '3.11.8',
      });
    });

    it('throws 422 when the environment does not exist', async () => {
      mockFindOneResult(null);

      await expect(resolvePythonRevision('missing')).rejects.toMatchObject({
        name: 'Error',
        status: 422,
        message: 'The selected Python environment is not ready.',
      });
    });

    it('throws 422 with the revision message when an explicit revision is missing', async () => {
      mockFindOneResult(null);

      await expect(resolvePythonRevision('env-1', 'rev-old')).rejects.toMatchObject({
        status: 422,
        message: 'The recorded Python environment revision is no longer available.',
      });
    });

    it.each([
      {
        label: 'active revision is not ready',
        revisions: [{ id: 'rev-2', stage: 'building', pythonVersion: '3.12.4' }],
      },
      {
        label: 'active revision has no pythonVersion',
        revisions: [{ id: 'rev-2', stage: 'ready' }],
      },
      {
        label: 'active revision is absent',
        revisions: [{ id: 'rev-1', stage: 'ready', pythonVersion: '3.11.8' }],
      },
    ])('throws 422 when $label', async ({ revisions }) => {
      mockFindOneResult({
        name: 'data-pipeline',
        activeRevisionId: 'rev-2',
        revisions,
      });

      await expect(resolvePythonRevision('env-1')).rejects.toEqual(
        expect.objectContaining({
          status: 422,
          message: 'The selected Python environment is not ready.',
        })
      );
    });

    it.each([
      {
        label: 'explicit revision is failed',
        revisions: [{ id: 'rev-1', stage: 'failed', pythonVersion: '3.11.8' }],
      },
      {
        label: 'explicit revision lacks pythonVersion',
        revisions: [{ id: 'rev-1', stage: 'ready', pythonVersion: '' }],
      },
    ])('throws 422 with the revision message when $label', async ({ revisions }) => {
      mockFindOneResult({
        name: 'data-pipeline',
        activeRevisionId: 'rev-2',
        revisions,
      });

      await expect(resolvePythonRevision('env-1', 'rev-1')).rejects.toEqual(
        expect.objectContaining({
          status: 422,
          message: 'The recorded Python environment revision is no longer available.',
        })
      );
    });
  });

  describe('listReadyPythonEnvironments', () => {
    it('returns only environments with a ready active revision and pythonVersion', async () => {
      const { select, sort, lean } = mockFindResult([
        {
          _id: 'env-1',
          name: 'alpha',
          activeRevisionId: 'rev-1',
          revisions: [{ id: 'rev-1', stage: 'ready', pythonVersion: '3.12.4' }],
        },
        {
          _id: 'env-2',
          name: 'building-env',
          activeRevisionId: 'rev-2',
          revisions: [{ id: 'rev-2', stage: 'building', pythonVersion: '3.12.4' }],
        },
        {
          _id: 'env-3',
          name: 'missing-version',
          activeRevisionId: 'rev-3',
          revisions: [{ id: 'rev-3', stage: 'ready' }],
        },
        {
          _id: 'env-4',
          name: 'missing-revision',
          activeRevisionId: 'rev-4',
          revisions: [{ id: 'other', stage: 'ready', pythonVersion: '3.11.8' }],
        },
        {
          _id: 'env-5',
          name: 'zeta',
          activeRevisionId: 'rev-5',
          revisions: [
            { id: 'rev-old', stage: 'ready', pythonVersion: '3.10.12' },
            { id: 'rev-5', stage: 'ready', pythonVersion: '3.13.0' },
          ],
        },
      ]);

      const ready = await listReadyPythonEnvironments();

      expect(ready).toEqual([
        { id: 'env-1', name: 'alpha', pythonVersion: '3.12.4' },
        { id: 'env-5', name: 'zeta', pythonVersion: '3.13.0' },
      ]);
      expect(findMock).toHaveBeenCalledWith({
        host: pythonEnvironmentHost,
        deleting: { $ne: true },
        activeRevisionId: { $exists: true },
      });
      expect(select).toHaveBeenCalledWith(
        'name activeRevisionId revisions.id revisions.stage revisions.pythonVersion'
      );
      expect(sort).toHaveBeenCalledWith({ nameKey: 1 });
      expect(lean).toHaveBeenCalledTimes(1);
    });

    it('returns an empty list when no environments match', async () => {
      mockFindResult([]);

      await expect(listReadyPythonEnvironments()).resolves.toEqual([]);
    });
  });
});
