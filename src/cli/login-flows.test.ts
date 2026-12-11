/** @vitest-environment node */
import { createServer, type Server } from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
import { CLI_API_VERSION, CliError } from '../lib/cli/contract';
import {
  buildBrowserApprovalUrl,
  parsePostToken,
  renderResultPage,
  renderStatusPage,
  runBrowserLogin,
} from './browser-login';
import { buildDeviceVerificationUrl, runDeviceLogin } from './device-login';

const servers: Server[] = [];
const validToken = 'servermon_pat_' + 'x'.repeat(43);

afterAll(async () => {
  await Promise.all(
    servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve())))
  );
});

async function startFakeServer(
  handler: (
    url: string,
    method: string,
    body: unknown,
    auth?: string
  ) => {
    status: number;
    json: unknown;
  }
) {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const parsed = raw ? JSON.parse(raw) : null;
      const result = handler(
        req.url ?? '/',
        req.method ?? 'GET',
        parsed,
        req.headers.authorization
      );
      res.statusCode = result.status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result.json));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
  return `http://127.0.0.1:${addr.port}`;
}

describe('CLI browser and device login helpers', () => {
  it('escapes HTML and parses loopback token payloads safely', () => {
    expect(renderStatusPage('<prod>')).toContain('&lt;prod&gt;');
    expect(renderResultPage(false, 'Bad <token>', 'prod')).toContain('Bad &lt;token&gt;');
    expect(renderResultPage(true, '', 'prod')).toContain('Token delivered and verified');
    expect(parsePostToken(`token=${encodeURIComponent(validToken)}`)).toBe(validToken);
    expect(() => parsePostToken('token=   ')).toThrow(CliError);
    expect(buildBrowserApprovalUrl('https://s.test', 'http://127.0.0.1:99/abc', 'box')).toContain(
      'https://s.test/cli/link?'
    );
    expect(buildDeviceVerificationUrl('https://s.test', '/cli/device', 'ABC-234', 'box')).toContain(
      'https://s.test/cli/device?'
    );
  });
});

describe('runBrowserLogin', () => {
  it('delivers and verifies a token via loopback and refuses replay after completion', async () => {
    const server = await startFakeServer((url, _method, _body, auth) => {
      if (url === '/api/cli/v1/session' && auth === `Bearer ${validToken}`) {
        return {
          status: 200,
          json: {
            success: true,
            data: { scope: 'read' },
            meta: { apiVersion: CLI_API_VERSION, requestId: 'req-1' },
          },
        };
      }
      return {
        status: 401,
        json: {
          success: false,
          error: { code: 'INVALID_TOKEN', message: 'Unauthorized' },
          meta: { apiVersion: CLI_API_VERSION, requestId: 'req-2' },
        },
      };
    });

    const saved: Array<{ context: string; server: string; token: string }> = [];
    let getStatus = 0;
    let postStatus = 0;
    let replayStatus = 0;
    let postBody = '';
    let browserTask: Promise<void> = Promise.resolve();

    const result = await runBrowserLogin({
      server,
      contextName: 'browser-test',
      machine: false,
      interactive: true,
      timeoutMs: 5000,
      persistContext: async (context, s, t) => {
        saved.push({ context, server: s, token: t });
      },
      openBrowser: (approvalUrl) => {
        browserTask = (async () => {
          const callback = new URL(approvalUrl).searchParams.get('callback')!;
          const getResp = await fetch(callback);
          getStatus = getResp.status;
          const postResp = await fetch(callback, {
            method: 'POST',
            headers: { 'content-type': 'text/plain' },
            body: `token=${encodeURIComponent(validToken)}`,
          });
          postStatus = postResp.status;
          postBody = await postResp.text();
          // Attempt replay while server is closing/closed or finished
          try {
            const replay = await fetch(callback, {
              method: 'POST',
              body: `token=${encodeURIComponent(validToken)}`,
            });
            replayStatus = replay.status;
          } catch {
            replayStatus = 404;
          }
        })();
      },
    });
    await browserTask;

    expect(result).toEqual({ context: 'browser-test', server, method: 'browser' });
    expect(getStatus).toBe(200);
    expect(postStatus).toBe(200);
    expect(postBody).toContain('Token delivered and verified');
    expect(replayStatus).toBe(404);
    expect(saved).toEqual([{ context: 'browser-test', server, token: validToken }]);
  });

  it('surfaces rejected tokens and saves nothing', async () => {
    const server = await startFakeServer(() => ({
      status: 401,
      json: {
        success: false,
        error: { code: 'INVALID_TOKEN', message: 'Token rejected by server' },
        meta: { apiVersion: CLI_API_VERSION, requestId: 'req-rej' },
      },
    }));

    const saved: unknown[] = [];
    let postText = '';
    let browserTask: Promise<void> = Promise.resolve();

    await expect(
      runBrowserLogin({
        server,
        contextName: 'browser-bad',
        machine: false,
        interactive: true,
        timeoutMs: 5000,
        persistContext: async (c, s, t) => {
          saved.push({ c, s, t });
        },
        openBrowser: (approvalUrl) => {
          browserTask = (async () => {
            const callback = new URL(approvalUrl).searchParams.get('callback')!;
            const postResp = await fetch(callback, {
              method: 'POST',
              body: `token=${encodeURIComponent(validToken)}`,
            });
            postText = await postResp.text();
          })();
        },
      })
    ).rejects.toThrow(/Token rejected by server/);
    await browserTask;

    expect(postText).toContain('Token rejected by server');
    expect(saved).toEqual([]);
  });

  it('times out cleanly when the browser never responds', async () => {
    await expect(
      runBrowserLogin({
        server: 'https://servermon.example',
        contextName: 'timeout-test',
        machine: false,
        interactive: true,
        timeoutMs: 80,
        openBrowser: () => undefined,
      })
    ).rejects.toThrow(/Timed out/);
  });
});

describe('runDeviceLogin', () => {
  it('polls pending then approved, verifies against /session, and saves context', async () => {
    let pollCount = 0;
    const server = await startFakeServer((url, _method, _body, auth) => {
      if (url === '/api/cli/v1/device/start') {
        return {
          status: 201,
          json: {
            success: true,
            data: {
              apiMajor: 1,
              userCode: 'ABC-234',
              verificationPath: '/cli/device',
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
              intervalSeconds: 1,
            },
            meta: { apiVersion: CLI_API_VERSION, requestId: 's1' },
          },
        };
      }
      if (url === '/api/cli/v1/device/poll') {
        pollCount++;
        return {
          status: 200,
          json: {
            success: true,
            data:
              pollCount === 1
                ? { status: 'pending' }
                : { status: 'approved', token: validToken, tokenName: 'ssh-box' },
            meta: { apiVersion: CLI_API_VERSION, requestId: 'p1' },
          },
        };
      }
      if (url === '/api/cli/v1/session' && auth === `Bearer ${validToken}`) {
        return {
          status: 200,
          json: {
            success: true,
            data: { scope: 'read' },
            meta: { apiVersion: CLI_API_VERSION, requestId: 'v1' },
          },
        };
      }
      return {
        status: 404,
        json: {
          success: false,
          error: { code: 'RECORD_NOT_FOUND', message: 'Not found' },
          meta: { apiVersion: CLI_API_VERSION, requestId: 'err' },
        },
      };
    });

    const opened: string[] = [];
    const saved: Array<{ context: string; server: string; token: string }> = [];

    const result = await runDeviceLogin({
      server,
      contextName: 'remote',
      machine: false,
      interactive: true,
      pollIntervalMs: 20,
      timeoutMs: 2000,
      openBrowser: (url) => opened.push(url),
      persistContext: async (context, s, t) => {
        saved.push({ context, server: s, token: t });
      },
    });

    expect(pollCount).toBe(2);
    expect(opened[0]).toContain(`${server}/cli/device?code=ABC-234`);
    expect(saved).toEqual([{ context: 'remote', server, token: validToken }]);
    expect(result).toEqual({
      context: 'remote',
      server,
      tokenName: 'ssh-box',
      method: 'device',
    });
  });

  it('fails with a clear message when denied in the web UI', async () => {
    const server = await startFakeServer((url) => {
      if (url === '/api/cli/v1/device/start') {
        return {
          status: 201,
          json: {
            success: true,
            data: {
              apiMajor: 1,
              userCode: 'DEN-999',
              verificationPath: '/cli/device',
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
              intervalSeconds: 1,
            },
            meta: { apiVersion: CLI_API_VERSION, requestId: 's1' },
          },
        };
      }
      return {
        status: 200,
        json: {
          success: true,
          data: { status: 'denied' },
          meta: { apiVersion: CLI_API_VERSION, requestId: 'p1' },
        },
      };
    });

    await expect(
      runDeviceLogin({
        server,
        contextName: 'remote',
        machine: false,
        interactive: true,
        pollIntervalMs: 10,
        timeoutMs: 1000,
        openBrowser: () => undefined,
      })
    ).rejects.toThrow(/denied/i);
  });
});
