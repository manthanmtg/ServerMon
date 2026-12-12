import {
  PythonEnvironmentError,
  resolvePythonRevision,
} from '@/lib/python-environments/references';
import type { ScriptDraft } from '@/modules/script-runner/types';
import { openEnvironment } from './environment';
import { findScript, storeScript, storedDraft } from './store';
import { validateLinkedEnvironment, withLinkMutation } from './variables';

function validatePythonLanguage(language: ScriptDraft['language'] | undefined) {
  if (language !== 'python') {
    throw new PythonEnvironmentError('Managed environments are available for Python scripts.', 422);
  }
}

export function createSavedScript(draft: ScriptDraft) {
  if (draft.pythonEnvironmentId) validatePythonLanguage(draft.language);
  if (!draft.envVarIds?.length && !draft.envGroupIds?.length && !draft.pythonEnvironmentId) {
    return storeScript(draft);
  }
  return withLinkMutation(async () => {
    if (draft.pythonEnvironmentId) await resolvePythonRevision(draft.pythonEnvironmentId);
    await validateLinkedEnvironment(draft, draft.env);
    return storeScript(draft);
  });
}

export function patchSavedScript(id: string, draft: Partial<ScriptDraft>) {
  return withLinkMutation(async () => {
    const current = await findScript(id).select('+environmentSeal').lean();
    if (!current) return null;
    const pythonEnvironmentId =
      draft.pythonEnvironmentId === undefined
        ? current.pythonEnvironmentId
        : draft.pythonEnvironmentId;
    if (pythonEnvironmentId) {
      validatePythonLanguage(draft.language ?? current.language);
      await resolvePythonRevision(pythonEnvironmentId);
    }
    await validateLinkedEnvironment(
      {
        envVarIds: draft.envVarIds ?? current.envVarIds,
        envGroupIds: draft.envGroupIds ?? current.envGroupIds,
      },
      draft.env ?? openEnvironment(current.environmentSeal)
    );
    return findScript(id)
      .findOneAndUpdate({}, { $set: storedDraft(draft) }, { returnDocument: 'after' })
      .select('+source +environmentSeal +attachments')
      .lean();
  });
}
