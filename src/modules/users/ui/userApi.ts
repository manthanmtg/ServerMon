import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { OSUser, WebUser } from './types';

export function isOSUserPayload(payload: unknown): payload is OSUser[] {
  return (
    Array.isArray(payload) &&
    payload.every(
      (item) =>
        item !== null &&
        typeof item === 'object' &&
        typeof (item as { username?: unknown }).username === 'string'
    )
  );
}

export function isWebUserPayload(payload: unknown): payload is WebUser[] {
  return (
    Array.isArray(payload) &&
    payload.every(
      (item) =>
        item !== null &&
        typeof item === 'object' &&
        typeof (item as { id?: unknown }).id === 'string' &&
        typeof (item as { username?: unknown }).username === 'string'
    )
  );
}

export async function extractApiErrorMessage(res: Response, fallback: string): Promise<string> {
  const payload = await safeJson<{ error?: unknown }>(res);
  if (typeof payload?.error === 'string' && payload.error.trim().length > 0) {
    return payload.error;
  }
  if (typeof res.status === 'number' && res.status > 0) {
    return `${fallback} (HTTP ${res.status})`;
  }
  return fallback;
}

export async function fetchUsersList<T>(
  type: 'os' | 'web',
  guard: (payload: unknown) => payload is T[],
  signal?: AbortSignal
): Promise<T[]> {
  const res = await resilientFetch(`/api/modules/users?type=${type}`, {
    cache: 'no-store',
    signal,
    timeout: 10000,
    retries: 1,
    retryDelay: 250,
    retryOnStatuses: [502, 503, 504],
  });

  if (!res.ok) {
    throw new Error(
      await extractApiErrorMessage(res, `Failed to load ${type.toUpperCase()} users`)
    );
  }

  const payload = await safeJson<unknown>(res);
  if (!guard(payload)) {
    throw new Error(`Received invalid ${type.toUpperCase()} users payload`);
  }

  return payload;
}

export async function mutateUsersApi(
  url: string,
  options: RequestInit & { fallbackError: string }
): Promise<void> {
  const { fallbackError, headers, ...rest } = options;
  const res = await resilientFetch(url, {
    ...rest,
    timeout: 15000,
    headers: {
      ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
  });

  if (!res.ok) {
    throw new Error(await extractApiErrorMessage(res, fallbackError));
  }
}
