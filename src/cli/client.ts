import { CLI_API_PATH, CLI_API_VERSION, CliError, cliEnvelopeSchema } from '../lib/cli/contract';
import type { Credentials } from './contexts';
import { z } from 'zod';

export const cliResourcesSchema = z.array(
  z.object({
    name: z.string(),
    description: z.string(),
    actions: z.array(z.object({ name: z.string() }).passthrough()),
  })
);
const capabilitySchema = z.object({ resources: cliResourcesSchema });

export type CliCatalog = z.infer<typeof capabilitySchema>;

export async function cliRequest(
  credentials: Credentials,
  path: string,
  input?: unknown,
  signal?: AbortSignal
) {
  let response: Response;
  const timeout = AbortSignal.timeout(
    path === '/resources/databases/publish'
      ? 150000
      : path.startsWith('/resources/databases') || path.startsWith('/resources/fleet.nodes/')
        ? 60_000
        : 10_000
  );
  try {
    response = await fetch(credentials.server + CLI_API_PATH + path, {
      method: input === undefined ? 'GET' : 'POST',
      redirect: 'manual',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: {
        authorization: 'Bearer ' + credentials.token,
        'x-servermon-cli-version': String(CLI_API_VERSION),
        accept: 'application/json',
        ...(input === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: input === undefined ? undefined : JSON.stringify(input),
    });
  } catch (error) {
    if (signal?.aborted) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      const aborted = new Error('Aborted');
      aborted.name = 'AbortError';
      throw aborted;
    }
    throw new CliError('TRANSPORT_ERROR', 'Could not reach the ServerMon instance.');
  }
  const body: unknown = await response.json().catch(() => undefined);
  const result = cliEnvelopeSchema.safeParse(body);
  if (!result.success || result.data.success !== response.ok) {
    if (response.status === 429 || response.status >= 500) {
      throw new CliError('TRANSPORT_ERROR', 'The ServerMon instance is temporarily unavailable.');
    }
    throw new CliError('INCOMPATIBLE_VERSION', 'The server did not return a CLI API v1 response.');
  }
  if (!result.data.success) {
    const { code, message, fields } = result.data.error;
    throw new CliError(code, message, fields, result.data.meta.requestId);
  }
  return result.data;
}

export async function readCapabilities(credentials: Credentials) {
  const response = await cliRequest(credentials, '/capabilities');
  const catalog = capabilitySchema.safeParse(response.data);
  if (!catalog.success) {
    throw new CliError('INCOMPATIBLE_VERSION', 'Invalid ServerMon capability catalog.');
  }
  return { ...response, data: catalog.data };
}
