import { spawn } from 'node:child_process';
import { hostname } from 'node:os';
import { CLI_API_PATH, CLI_API_VERSION, CliError, cliEnvelopeSchema } from '../lib/cli/contract';
import { cliTokenName } from '../lib/cli/token-settings';
import { validateServer } from './contexts';

export function resolveLoginServer(explicitServer?: string): string {
  const raw = explicitServer ?? process.env.SERVERMON_SERVER;
  if (!raw) {
    throw new CliError('INVALID_INPUT', 'Auth login requires --server URL.');
  }
  return validateServer(raw);
}

export function requireInteractiveLoginTerminal(
  machine: boolean,
  mode: 'browser' | 'device',
  interactiveOverride?: boolean
): void {
  const isInteractive =
    interactiveOverride ??
    (!machine && Boolean(process.stdin.isTTY) && Boolean(process.stderr.isTTY));
  if (!isInteractive) {
    throw new CliError(
      'INVALID_INPUT',
      `${mode === 'browser' ? 'Browser' : 'Device'} login is interactive and requires a terminal. Use --token-stdin in scripts.`
    );
  }
}

export function suggestTokenName(contextName: string, fallback: string): string {
  const host = hostname()
    .replace(/[^a-zA-Z0-9 _.-]/g, '')
    .trim();
  const raw =
    contextName === 'default' ? host || fallback : host ? `${host}-${contextName}` : contextName;
  const trimmed = raw
    .replace(/^[^a-zA-Z0-9]+/, '')
    .slice(0, 60)
    .trim();
  return cliTokenName.safeParse(trimmed).success ? trimmed : fallback;
}

export function openBrowserUrl(url: string): void {
  try {
    const [cmd, args]: [string, string[]] =
      process.platform === 'darwin'
        ? ['open', [url]]
        : process.platform === 'win32'
          ? ['cmd', ['/c', 'start', '', url]]
          : ['xdg-open', [url]];
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // Best effort only; the URL is always printed to stderr.
  }
}

export async function publicCliPost(
  server: string,
  path: string,
  input: unknown,
  signal?: AbortSignal
) {
  let response: Response;
  const timeout = AbortSignal.timeout(10_000);
  try {
    response = await fetch(server + CLI_API_PATH + path, {
      method: 'POST',
      redirect: 'manual',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: {
        'x-servermon-cli-version': String(CLI_API_VERSION),
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify(input),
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
