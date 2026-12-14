import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type {
  EnvVarInstruction,
  EnvVarMutationInput,
  EnvVarMutationResult,
  EnvVarRecord,
  EnvVarsSnapshot,
} from '../types';

const SNAPSHOT_TIMEOUT_MS = 10_000;
const MUTATION_TIMEOUT_MS = 15_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isEnvVarRecord(value: unknown): value is EnvVarRecord {
  return (
    isRecord(value) &&
    typeof value.key === 'string' &&
    typeof value.value === 'string' &&
    typeof value.scope === 'string' &&
    typeof value.sensitive === 'boolean' &&
    typeof value.inCurrentSession === 'boolean'
  );
}

function isEnvVarInstruction(value: unknown): value is EnvVarInstruction {
  return (
    isRecord(value) &&
    typeof value.title === 'string' &&
    typeof value.command === 'string' &&
    typeof value.description === 'string'
  );
}

export function isEnvVarsSnapshot(value: unknown): value is EnvVarsSnapshot {
  if (!isRecord(value)) {
    return false;
  }

  if (!isRecord(value.target) || !isRecord(value.systemInstructions)) {
    return false;
  }

  const { persistent, session, systemInstructions } = value;
  return (
    Array.isArray(persistent) &&
    persistent.every(isEnvVarRecord) &&
    Array.isArray(session) &&
    session.every(isEnvVarRecord) &&
    isEnvVarInstruction(systemInstructions.addTemplate) &&
    isEnvVarInstruction(systemInstructions.deleteTemplate)
  );
}

export function isEnvVarMutationResult(value: unknown): value is EnvVarMutationResult {
  return isRecord(value) && typeof value.applied === 'boolean' && typeof value.message === 'string';
}

export async function extractEnvVarsErrorMessage(res: Response, fallback: string): Promise<string> {
  const payload = await safeJson<{ error?: unknown }>(res);
  if (typeof payload?.error === 'string' && payload.error.trim().length > 0) {
    return payload.error;
  }
  if (typeof res.status === 'number' && res.status > 0) {
    return `${fallback} (HTTP ${res.status})`;
  }
  return fallback;
}

export async function fetchEnvVarsSnapshot(signal?: AbortSignal): Promise<EnvVarsSnapshot> {
  const res = await resilientFetch('/api/modules/env-vars', {
    cache: 'no-store',
    signal,
    timeout: SNAPSHOT_TIMEOUT_MS,
    retries: 1,
    retryDelay: 250,
    retryOnStatuses: [502, 503, 504],
  });

  if (!res.ok) {
    throw new Error(await extractEnvVarsErrorMessage(res, 'Failed to load environment variables'));
  }

  const payload = await safeJson<unknown>(res);
  if (!isEnvVarsSnapshot(payload)) {
    throw new Error('Received invalid environment variables payload');
  }

  return payload;
}

export async function mutateEnvVar(
  method: 'POST' | 'DELETE',
  payload: EnvVarMutationInput
): Promise<EnvVarMutationResult> {
  const fallback = method === 'POST' ? 'Failed to save variable' : 'Failed to delete variable';
  const res = await resilientFetch('/api/modules/env-vars', {
    method,
    timeout: MUTATION_TIMEOUT_MS,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(await extractEnvVarsErrorMessage(res, fallback));
  }

  const data = await safeJson<unknown>(res);
  if (!isEnvVarMutationResult(data)) {
    throw new Error('Received invalid environment variable response');
  }

  return data;
}
