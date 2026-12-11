import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { CliError } from '../lib/cli/contract';
import { CLI_USER_CODE_ALPHABET } from '../lib/cli/token-settings';
import { cliRequest } from './client';
import { saveContext, validateToken } from './contexts';
import {
  openBrowserUrl,
  publicCliPost,
  requireInteractiveLoginTerminal,
  suggestTokenName,
} from './login-helpers';

export const DEVICE_LOGIN_TIMEOUT_MS = 10 * 60 * 1000;

const startResponseSchema = z.object({
  userCode: z.string(),
  verificationPath: z.string(),
  expiresAt: z.string(),
  intervalSeconds: z.number().int().positive().default(3),
});

const pollResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('denied') }),
  z.object({
    status: z.literal('approved'),
    token: z.string(),
    tokenName: z.string().optional(),
    expiresAt: z.string().optional(),
  }),
]);

export function generateDeviceCode(): string {
  return randomBytes(32).toString('base64url');
}

export function generateClientUserCode(): string {
  const pick = () => {
    const bytes = randomBytes(1);
    return CLI_USER_CODE_ALPHABET[bytes[0] % CLI_USER_CODE_ALPHABET.length];
  };
  return `${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}`;
}

export function buildDeviceVerificationUrl(
  server: string,
  verificationPath: string,
  userCode: string,
  name: string
): string {
  const path = verificationPath.startsWith('/') ? verificationPath : '/' + verificationPath;
  const query = new URLSearchParams({ code: userCode, name });
  return `${server}${path}?${query.toString()}`;
}

async function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    const abortError = new Error('Interrupted');
    abortError.name = 'AbortError';
    throw abortError;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      const abortError = new Error('Interrupted');
      abortError.name = 'AbortError';
      reject(abortError);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export interface DeviceLoginOptions {
  server: string;
  contextName: string;
  machine: boolean;
  timeoutMs?: number;
  pollIntervalMs?: number;
  interactive?: boolean;
  openBrowser?: (url: string) => void;
  verifyToken?: (server: string, token: string) => Promise<void>;
  persistContext?: (contextName: string, server: string, token: string) => Promise<void>;
}

export async function runDeviceLogin(options: DeviceLoginOptions) {
  requireInteractiveLoginTerminal(options.machine, 'device', options.interactive);

  const timeoutMs = options.timeoutMs ?? DEVICE_LOGIN_TIMEOUT_MS;
  const openBrowser = options.openBrowser ?? openBrowserUrl;
  const verifyToken =
    options.verifyToken ??
    (async (server: string, token: string) => {
      await cliRequest({ server, token }, '/session');
    });
  const persistContext =
    options.persistContext ??
    (async (name: string, server: string, token: string) => {
      await saveContext(name, { server, token });
    });

  const controller = new AbortController();
  const onSigint = () => controller.abort();
  process.once('SIGINT', onSigint);

  try {
    const deviceCode = generateDeviceCode();
    const initialUserCode = generateClientUserCode();
    const suggestedName = suggestTokenName(options.contextName, 'cli-device');

    const startedEnvelope = await publicCliPost(
      options.server,
      '/device/start',
      { deviceCode, userCode: initialUserCode },
      controller.signal
    );
    const startedParsed = startResponseSchema.safeParse(startedEnvelope.data);
    if (!startedParsed.success) {
      throw new CliError('INCOMPATIBLE_VERSION', 'Invalid device login start response.');
    }

    const { userCode, verificationPath, intervalSeconds } = startedParsed.data;
    const verificationUrl = buildDeviceVerificationUrl(
      options.server,
      verificationPath,
      userCode,
      suggestedName
    );
    const shortUrl = `${options.server}${verificationPath.startsWith('/') ? verificationPath : '/' + verificationPath}`;

    process.stderr.write(
      'Open this URL in any browser, sign in as admin, and approve:\n' +
        `  ${verificationUrl}\n` +
        `Or open ${shortUrl} and enter device code: ${userCode}\n` +
        'Waiting for approval (10 minutes, Ctrl+C to cancel)…\n'
    );
    openBrowser(verificationUrl);

    const intervalMs = options.pollIntervalMs ?? intervalSeconds * 1000;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      await sleepWithAbort(intervalMs, controller.signal);
      let pollEnvelope: Awaited<ReturnType<typeof publicCliPost>>;
      try {
        pollEnvelope = await publicCliPost(
          options.server,
          '/device/poll',
          { deviceCode },
          controller.signal
        );
      } catch (error) {
        if (error instanceof CliError && error.code === 'TRANSPORT_ERROR') {
          process.stderr.write(`Poll failed (${error.message}); retrying…\n`);
          continue;
        }
        throw error;
      }

      const pollParsed = pollResponseSchema.safeParse(pollEnvelope.data);
      if (!pollParsed.success) {
        throw new CliError('INCOMPATIBLE_VERSION', 'Invalid device login poll response.');
      }
      const status = pollParsed.data;
      if (status.status === 'pending') continue;
      if (status.status === 'denied') {
        throw new CliError('CONFLICT', 'The device login was denied in the web UI.');
      }

      const token = validateToken(status.token);
      await verifyToken(options.server, token);
      await persistContext(options.contextName, options.server, token);
      return {
        context: options.contextName,
        server: options.server,
        tokenName: status.tokenName ?? userCode,
        method: 'device' as const,
      };
    }

    throw new CliError('INVALID_INPUT', 'Timed out waiting for device approval (10 minutes).');
  } finally {
    process.removeListener('SIGINT', onSigint);
  }
}
