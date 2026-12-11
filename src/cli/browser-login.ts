import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { CliError } from '../lib/cli/contract';
import { readCliText } from './arguments';
import { cliRequest } from './client';
import { saveContext, validateToken } from './contexts';
import { openBrowserUrl, requireInteractiveLoginTerminal, suggestTokenName } from './login-helpers';

export const BROWSER_LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

const PAGE_STYLE = `
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #09090b;
         color: #e4e4e7; display: flex; align-items: center; justify-content: center;
         min-height: 100vh; margin: 0; }
  main { width: min(560px, 92vw); }
  h1 { font-size: 1.25rem; margin: 0 0 .5rem; }
  p  { color: #a1a1aa; font-size: .875rem; line-height: 1.5; }
  .ok { color: #4ade80; } .bad { color: #f87171; }
  code { background: #18181b; border-radius: .375rem; padding: .125rem .375rem; }
`;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderStatusPage(contextName: string): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<title>servermon — waiting for approval</title>' +
    `<style>${PAGE_STYLE}</style></head><body><main>` +
    '<h1>servermon login</h1>' +
    '<p>Waiting for approval in your other browser tab.</p>' +
    `<p>Context <code>${escapeHtml(contextName)}</code> — approve the token there and this page confirms automatically when the CLI finishes.</p>` +
    '</main></body></html>'
  );
}

export function renderResultPage(success: boolean, message: string, contextName: string): string {
  const verdict = success
    ? `<p class="ok">Token delivered and verified for context <code>${escapeHtml(contextName)}</code>. You can close this tab.</p>`
    : `<p class="bad">${escapeHtml(message)}</p>`;
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<title>servermon login result</title>' +
    `<style>${PAGE_STYLE}</style></head><body><main>` +
    `<h1>servermon login</h1>${verdict}` +
    '</main></body></html>'
  );
}

export function buildBrowserApprovalUrl(server: string, callback: string, name: string): string {
  const query = new URLSearchParams({ callback, name });
  return `${server}/cli/link?${query.toString()}`;
}

export function parsePostToken(body: string): string {
  const params = new URLSearchParams(body);
  const raw = (params.get('token') ?? '').trim();
  if (!raw) {
    throw new CliError('INVALID_TOKEN', 'The delivery arrived without a token.');
  }
  return validateToken(raw);
}

function writeHtml(res: ServerResponse, status: number, htmlBody: string): Promise<void> {
  const payload = Buffer.from(htmlBody, 'utf8');
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST, GET, OPTIONS',
    'access-control-allow-headers': 'Content-Type',
    'content-length': String(payload.byteLength),
    connection: 'close',
  });
  return new Promise((resolve) => {
    res.end(payload, resolve);
  });
}

export interface BrowserLoginOptions {
  server: string;
  contextName: string;
  machine: boolean;
  timeoutMs?: number;
  interactive?: boolean;
  openBrowser?: (url: string) => void;
  verifyToken?: (server: string, token: string) => Promise<void>;
  persistContext?: (contextName: string, server: string, token: string) => Promise<void>;
}

export async function runBrowserLogin(options: BrowserLoginOptions) {
  requireInteractiveLoginTerminal(options.machine, 'browser', options.interactive);

  const timeoutMs = options.timeoutMs ?? BROWSER_LOGIN_TIMEOUT_MS;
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

  const secretPath = '/' + randomBytes(16).toString('hex');
  const suggestedName = suggestTokenName(options.contextName, 'cli-browser');

  let finished = false;
  let receivedToken: string | null = null;
  let failureError: CliError | null = null;
  let resolveDone!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'POST, GET, OPTIONS',
        'access-control-allow-headers': 'Content-Type',
        'cache-control': 'no-store',
      });
      res.end();
      return;
    }

    const reqPath = (req.url ?? '').split('?')[0];
    if (reqPath !== secretPath || finished) {
      await writeHtml(
        res,
        404,
        renderResultPage(false, 'This login page is no longer valid.', options.contextName)
      );
      return;
    }

    if (req.method === 'GET') {
      await writeHtml(res, 200, renderStatusPage(options.contextName));
      return;
    }

    if (req.method === 'POST') {
      try {
        const body = await readCliText(req, 8192);
        const token = parsePostToken(body);
        await verifyToken(options.server, token);
        await persistContext(options.contextName, options.server, token);
        finished = true;
        receivedToken = token;
        await writeHtml(res, 200, renderResultPage(true, '', options.contextName));
      } catch (error) {
        const cliError =
          error instanceof CliError ? error : new CliError('INVALID_TOKEN', 'The login failed.');
        finished = true;
        failureError = cliError;
        await writeHtml(res, 200, renderResultPage(false, cliError.message, options.contextName));
      } finally {
        resolveDone();
      }
      return;
    }

    await writeHtml(res, 405, renderResultPage(false, 'Method not allowed.', options.contextName));
  };

  const server = createServer((req, res) => {
    void handleRequest(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new CliError('INTERNAL_ERROR', 'Could not start the local callback listener.');
  }

  const callback = `http://127.0.0.1:${address.port}${secretPath}`;
  const approvalUrl = buildBrowserApprovalUrl(options.server, callback, suggestedName);

  process.stderr.write(
    'Opening the approval page in your browser…\n' +
      'If it does not open, open this URL on the same machine:\n' +
      `  ${approvalUrl}\n` +
      'Waiting for approval (5 minutes, Ctrl+C to cancel)…\n'
  );
  openBrowser(approvalUrl);

  let interrupted = false;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onSigint = () => {
    interrupted = true;
    resolveDone();
  };
  process.once('SIGINT', onSigint);

  try {
    timer = setTimeout(() => {
      timedOut = true;
      resolveDone();
    }, timeoutMs);
    await donePromise;
  } finally {
    if (timer) clearTimeout(timer);
    process.removeListener('SIGINT', onSigint);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  if (interrupted) {
    const abortError = new Error('Interrupted');
    abortError.name = 'AbortError';
    throw abortError;
  }
  if (failureError) {
    throw failureError;
  }
  if (timedOut || !receivedToken) {
    throw new CliError('INVALID_INPUT', 'Timed out waiting for browser approval (5 minutes).');
  }

  return {
    context: options.contextName,
    server: options.server,
    method: 'browser' as const,
  };
}
