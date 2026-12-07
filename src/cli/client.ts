import { CLI_API_PATH, CLI_API_VERSION, CliError, cliEnvelopeSchema } from '../lib/cli/contract';
import type { Credentials } from './contexts';

export async function cliRequest(credentials: Credentials, path: string, input?: unknown) {
  let response: Response;
  try {
    response = await fetch(credentials.server + CLI_API_PATH + path, {
      method: input === undefined ? 'GET' : 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      headers: {
        authorization: 'Bearer ' + credentials.token,
        'x-servermon-cli-version': String(CLI_API_VERSION),
        accept: 'application/json',
        ...(input === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: input === undefined ? undefined : JSON.stringify(input),
    });
  } catch {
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
