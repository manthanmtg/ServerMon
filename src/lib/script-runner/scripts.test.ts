// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScriptDraft } from '@/modules/script-runner/types';

const mocks = vi.hoisted(() => ({
  resolvePythonRevision: vi.fn(),
  openEnvironment: vi.fn(),
  findScript: vi.fn(),
  storeScript: vi.fn(),
  storedDraft: vi.fn(),
  validateLinkedEnvironment: vi.fn(),
  withLinkMutation: vi.fn(),
}));

vi.mock('@/lib/python-environments/references', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/python-environments/references')>();
  return {
    ...actual,
    resolvePythonRevision: mocks.resolvePythonRevision,
  };
});

vi.mock('./environment', () => ({
  openEnvironment: mocks.openEnvironment,
}));

vi.mock('./store', () => ({
  findScript: mocks.findScript,
  storeScript: mocks.storeScript,
  storedDraft: mocks.storedDraft,
}));

vi.mock('./variables', () => ({
  validateLinkedEnvironment: mocks.validateLinkedEnvironment,
  withLinkMutation: mocks.withLinkMutation,
}));

import { PythonEnvironmentError } from '@/lib/python-environments/references';
import { createSavedScript, patchSavedScript } from './scripts';

function makeDraft(overrides: Partial<ScriptDraft> = {}): ScriptDraft {
  return {
    title: 'Sample Script',
    source: 'echo ok',
    language: 'bash',
    env: [{ key: 'FOO', value: 'bar' }],
    cwd: '/var/lib/servermon-script',
    args: [],
    timeoutSeconds: 60,
    ...overrides,
  };
}

function makeSelectLeanChain<T>(value: T) {
  const lean = vi.fn().mockResolvedValue(value);
  const select = vi.fn().mockReturnValue({ lean });
  return { select, lean };
}

describe('script-runner scripts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.withLinkMutation.mockImplementation(async <T>(fn: () => Promise<T>) => fn());
    mocks.resolvePythonRevision.mockResolvedValue({ id: 'py-1', revision: 1 });
    mocks.validateLinkedEnvironment.mockResolvedValue(undefined);
    mocks.openEnvironment.mockReturnValue([{ key: 'SEALED', value: 'secret' }]);
    mocks.storedDraft.mockImplementation((draft: Partial<ScriptDraft>) => ({ ...draft }));
  });

  describe('createSavedScript', () => {
    it('stores directly without link mutation when no env or python links are set', async () => {
      const draft = makeDraft();
      const stored = { _id: 'script-1', ...draft };
      mocks.storeScript.mockResolvedValue(stored);

      const result = await createSavedScript(draft);

      expect(result).toBe(stored);
      expect(mocks.storeScript).toHaveBeenCalledWith(draft);
      expect(mocks.withLinkMutation).not.toHaveBeenCalled();
      expect(mocks.resolvePythonRevision).not.toHaveBeenCalled();
      expect(mocks.validateLinkedEnvironment).not.toHaveBeenCalled();
    });

    it('rejects non-python scripts with a pythonEnvironmentId before locking or storing', () => {
      const draft = makeDraft({ language: 'bash', pythonEnvironmentId: 'py-env-1' });

      expect(() => createSavedScript(draft)).toThrowError(PythonEnvironmentError);
      expect(() => createSavedScript(draft)).toThrow(
        'Managed environments are available for Python scripts.'
      );
      expect(mocks.withLinkMutation).not.toHaveBeenCalled();
      expect(mocks.storeScript).not.toHaveBeenCalled();
    });

    it('resolves python revision and validates linked env inside withLinkMutation', async () => {
      const draft = makeDraft({
        language: 'python',
        source: 'print("ok")',
        pythonEnvironmentId: 'py-env-1',
        envVarIds: ['var-1'],
      });
      const stored = { _id: 'script-2', ...draft };
      mocks.storeScript.mockResolvedValue(stored);

      const result = await createSavedScript(draft);

      expect(result).toBe(stored);
      expect(mocks.withLinkMutation).toHaveBeenCalledTimes(1);
      expect(mocks.resolvePythonRevision).toHaveBeenCalledWith('py-env-1');
      expect(mocks.validateLinkedEnvironment).toHaveBeenCalledWith(draft, draft.env);
      expect(mocks.storeScript).toHaveBeenCalledWith(draft);
    });

    it('validates linked env groups inside withLinkMutation without resolving python revision', async () => {
      const draft = makeDraft({ envGroupIds: ['group-1'] });
      const stored = { _id: 'script-3', ...draft };
      mocks.storeScript.mockResolvedValue(stored);

      const result = await createSavedScript(draft);

      expect(result).toBe(stored);
      expect(mocks.withLinkMutation).toHaveBeenCalledTimes(1);
      expect(mocks.resolvePythonRevision).not.toHaveBeenCalled();
      expect(mocks.validateLinkedEnvironment).toHaveBeenCalledWith(draft, draft.env);
      expect(mocks.storeScript).toHaveBeenCalledWith(draft);
    });

    it('does not store the script when linked environment validation fails', async () => {
      const draft = makeDraft({ envVarIds: ['missing-var'] });
      mocks.validateLinkedEnvironment.mockRejectedValue(new Error('Missing env var'));

      await expect(createSavedScript(draft)).rejects.toThrow('Missing env var');
      expect(mocks.storeScript).not.toHaveBeenCalled();
    });
  });

  describe('patchSavedScript', () => {
    it('returns null when the target script does not exist', async () => {
      const findChain = makeSelectLeanChain(null);
      mocks.findScript.mockReturnValue(findChain);

      const result = await patchSavedScript('missing-id', { title: 'Updated' });

      expect(result).toBeNull();
      expect(mocks.withLinkMutation).toHaveBeenCalledTimes(1);
      expect(findChain.select).toHaveBeenCalledWith('+environmentSeal');
      expect(mocks.resolvePythonRevision).not.toHaveBeenCalled();
      expect(mocks.validateLinkedEnvironment).not.toHaveBeenCalled();
    });

    it('preserves existing python env and language and validates against unsealed env', async () => {
      const current = {
        _id: 'script-1',
        language: 'python',
        pythonEnvironmentId: 'py-env-1',
        envVarIds: ['var-1'],
        envGroupIds: ['group-1'],
        environmentSeal: 'sealed-payload',
      };
      const updated = { ...current, title: 'Renamed' };
      const initialChain = makeSelectLeanChain(current);
      const updateChain = makeSelectLeanChain(updated);
      const findOneAndUpdate = vi.fn().mockReturnValue(updateChain);

      mocks.findScript.mockReturnValueOnce(initialChain).mockReturnValueOnce({ findOneAndUpdate });
      mocks.storedDraft.mockReturnValue({ title: 'Renamed' });

      const result = await patchSavedScript('script-1', { title: 'Renamed' });

      expect(result).toBe(updated);
      expect(mocks.resolvePythonRevision).toHaveBeenCalledWith('py-env-1');
      expect(mocks.openEnvironment).toHaveBeenCalledWith('sealed-payload');
      expect(mocks.validateLinkedEnvironment).toHaveBeenCalledWith(
        { envVarIds: ['var-1'], envGroupIds: ['group-1'] },
        [{ key: 'SEALED', value: 'secret' }]
      );
      expect(findOneAndUpdate).toHaveBeenCalledWith(
        {},
        { $set: { title: 'Renamed' } },
        { returnDocument: 'after' }
      );
      expect(updateChain.select).toHaveBeenCalledWith('+source +environmentSeal +attachments');
    });

    it('rejects changing language to non-python while keeping a linked pythonEnvironmentId', async () => {
      const current = {
        _id: 'script-1',
        language: 'python',
        pythonEnvironmentId: 'py-env-1',
        envVarIds: [],
        envGroupIds: [],
        environmentSeal: 'sealed-payload',
      };
      mocks.findScript.mockReturnValue(makeSelectLeanChain(current));

      const error = await patchSavedScript('script-1', { language: 'node' }).catch(
        (err: unknown) => err
      );
      expect(error).toBeInstanceOf(PythonEnvironmentError);
      expect(error).toMatchObject({
        status: 422,
        message: 'Managed environments are available for Python scripts.',
      });
      expect(mocks.resolvePythonRevision).not.toHaveBeenCalled();
      expect(mocks.validateLinkedEnvironment).not.toHaveBeenCalled();
    });

    it('clears pythonEnvironmentId and uses draft env overrides without opening sealed env', async () => {
      const current = {
        _id: 'script-1',
        language: 'python',
        pythonEnvironmentId: 'py-env-1',
        envVarIds: ['old-var'],
        envGroupIds: ['old-group'],
        environmentSeal: 'sealed-payload',
      };
      const draft: Partial<ScriptDraft> = {
        language: 'bash',
        pythonEnvironmentId: null,
        envVarIds: ['new-var'],
        envGroupIds: [],
        env: [{ key: 'NEW_KEY', value: 'new-value' }],
      };
      const updated = { ...current, ...draft };
      const initialChain = makeSelectLeanChain(current);
      const updateChain = makeSelectLeanChain(updated);
      const findOneAndUpdate = vi.fn().mockReturnValue(updateChain);

      mocks.findScript.mockReturnValueOnce(initialChain).mockReturnValueOnce({ findOneAndUpdate });

      const result = await patchSavedScript('script-1', draft);

      expect(result).toBe(updated);
      expect(mocks.resolvePythonRevision).not.toHaveBeenCalled();
      expect(mocks.openEnvironment).not.toHaveBeenCalled();
      expect(mocks.validateLinkedEnvironment).toHaveBeenCalledWith(
        { envVarIds: ['new-var'], envGroupIds: [] },
        [{ key: 'NEW_KEY', value: 'new-value' }]
      );
      expect(findOneAndUpdate).toHaveBeenCalledWith(
        {},
        { $set: draft },
        { returnDocument: 'after' }
      );
    });
  });
});
