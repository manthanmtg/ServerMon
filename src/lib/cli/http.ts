import { randomUUID } from 'node:crypto';
import { createLogger } from '@/lib/logger';
import { CLI_API_VERSION, CLI_INPUT_LIMIT, CLI_TOKEN_PATTERN, CliError } from './contract';
import { verifyCliToken } from './token-store';

const log = createLogger('api:cli');

interface CliResult {
  data: unknown;
  nextCursor?: string | null;
  status?: number;
}

function assertCliVersionHeader(request: Request) {
  const version = request.headers.get('x-servermon-cli-version');
  if (version !== null && version !== String(CLI_API_VERSION)) {
    throw new CliError('INCOMPATIBLE_VERSION', 'This server supports CLI API version 1.');
  }
}

async function authenticate(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  const credential =
    !request.headers.has('cookie') && token && CLI_TOKEN_PATTERN.test(token)
      ? await verifyCliToken(token)
      : null;
  if (!credential) {
    throw new CliError(
      'INVALID_TOKEN',
      'CLI token is missing, invalid, expired, or revoked. Run servermon auth login again or replace SERVERMON_TOKEN.'
    );
  }

  assertCliVersionHeader(request);
  return credential;
}

function formatCliResponse(
  result: CliResult,
  meta: { apiVersion: number; requestId: string },
  headers: Record<string, string>
) {
  return Response.json(
    {
      success: true,
      data: result.data,
      meta: result.nextCursor === undefined ? meta : { ...meta, nextCursor: result.nextCursor },
    },
    { status: result.status ?? 200, headers }
  );
}

function formatCliError(
  error: unknown,
  meta: { apiVersion: number; requestId: string },
  headers: Record<string, string>
) {
  if (!(error instanceof CliError)) log.error('CLI request failed', { requestId: meta.requestId });
  const failure =
    error instanceof CliError ? error : new CliError('INTERNAL_ERROR', 'The request failed.');
  return Response.json(
    {
      success: false,
      error: { code: failure.code, message: failure.message, fields: failure.fields },
      meta,
    },
    { status: failure.status, headers }
  );
}

export async function handleCliRequest(
  request: Request,
  action: (credential: Awaited<ReturnType<typeof authenticate>>) => CliResult | Promise<CliResult>
) {
  const requestId = randomUUID();
  const meta = { apiVersion: CLI_API_VERSION, requestId };
  const headers = { 'cache-control': 'private, no-store', 'x-request-id': requestId };

  try {
    return formatCliResponse(await action(await authenticate(request)), meta, headers);
  } catch (error) {
    return formatCliError(error, meta, headers);
  }
}

export async function handlePublicCliRequest(
  request: Request,
  action: () => CliResult | Promise<CliResult>
) {
  const requestId = randomUUID();
  const meta = { apiVersion: CLI_API_VERSION, requestId };
  const headers = { 'cache-control': 'private, no-store', 'x-request-id': requestId };

  try {
    assertCliVersionHeader(request);
    return formatCliResponse(await action(), meta, headers);
  } catch (error) {
    return formatCliError(error, meta, headers);
  }
}

export async function readCliRequestBody(
  request: Request,
  limit = CLI_INPUT_LIMIT
): Promise<unknown> {
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  ) {
    throw new CliError('INVALID_INPUT', 'Content-Type must be application/json.');
  }
  const tooLarge = () => new CliError('INPUT_TOO_LARGE', `JSON input exceeds ${limit / 1024} KiB.`);
  if (Number(request.headers.get('content-length')) > limit) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new CliError('INVALID_INPUT', 'Expected a JSON input object.');

  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError('INVALID_INPUT', 'Expected a valid UTF-8 JSON input object.');
  } finally {
    reader.releaseLock();
  }
}
