/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CliError } from './contract';

const mockLog = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
}));

const mockVerifyCliToken = vi.hoisted(() => vi.fn());

vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLog,
}));

vi.mock('./token-store', () => ({
  verifyCliToken: mockVerifyCliToken,
}));

import { handleCliRequest, handlePublicCliRequest, readCliRequestBody } from './http';

const VALID_TOKEN = `servermon_pat_${'A'.repeat(43)}`;

function makeCredential() {
  return {
    scope: 'read',
    permissions: ['read'] as const,
    tokenName: 'ci-runner',
    expiresAt: '2027-01-01T00:00:00.000Z',
  };
}

describe('CLI HTTP helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('handleCliRequest', () => {
    it('rejects requests without a valid bearer token format before hitting token store', async () => {
      const noHeader = await handleCliRequest(
        new Request('http://localhost/api/cli/v1/session'),
        vi.fn()
      );
      expect(noHeader.status).toBe(401);
      expect(await noHeader.json()).toMatchObject({
        success: false,
        error: { code: 'INVALID_TOKEN' },
      });

      const badPattern = await handleCliRequest(
        new Request('http://localhost/api/cli/v1/session', {
          headers: { authorization: 'Bearer not_a_valid_pat' },
        }),
        vi.fn()
      );
      expect(badPattern.status).toBe(401);
      expect(mockVerifyCliToken).not.toHaveBeenCalled();
    });

    it('rejects requests that include a cookie header even with a valid bearer token', async () => {
      const res = await handleCliRequest(
        new Request('http://localhost/api/cli/v1/session', {
          headers: {
            authorization: `Bearer ${VALID_TOKEN}`,
            cookie: 'session=abc',
          },
        }),
        vi.fn()
      );

      expect(res.status).toBe(401);
      expect(mockVerifyCliToken).not.toHaveBeenCalled();
      expect(await res.json()).toMatchObject({
        success: false,
        error: { code: 'INVALID_TOKEN' },
      });
    });

    it('rejects when verifyCliToken returns null', async () => {
      mockVerifyCliToken.mockResolvedValueOnce(null);

      const res = await handleCliRequest(
        new Request('http://localhost/api/cli/v1/session', {
          headers: { authorization: `Bearer ${VALID_TOKEN}` },
        }),
        vi.fn()
      );

      expect(mockVerifyCliToken).toHaveBeenCalledWith(VALID_TOKEN);
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({
        success: false,
        error: { code: 'INVALID_TOKEN' },
      });
    });

    it('rejects incompatible x-servermon-cli-version headers', async () => {
      mockVerifyCliToken.mockResolvedValueOnce(makeCredential());
      const action = vi.fn();

      const res = await handleCliRequest(
        new Request('http://localhost/api/cli/v1/session', {
          headers: {
            authorization: `Bearer ${VALID_TOKEN}`,
            'x-servermon-cli-version': '99',
          },
        }),
        action
      );

      expect(res.status).toBe(426);
      expect(action).not.toHaveBeenCalled();
      expect(await res.json()).toMatchObject({
        success: false,
        error: {
          code: 'INCOMPATIBLE_VERSION',
          message: 'This server supports CLI API version 1.',
        },
      });
    });

    it('returns formatted response with security headers, request id, and optional cursor', async () => {
      const credential = makeCredential();
      mockVerifyCliToken.mockResolvedValueOnce(credential);

      const res = await handleCliRequest(
        new Request('http://localhost/api/cli/v1/resources/nodes/list', {
          headers: {
            authorization: `bearer ${VALID_TOKEN}`,
            'x-servermon-cli-version': '1',
          },
        }),
        (cred) => {
          expect(cred).toEqual(credential);
          return { data: { items: ['node-1'] }, nextCursor: 'cursor-2', status: 200 };
        }
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      const requestId = res.headers.get('x-request-id');
      expect(requestId).toBeTruthy();

      expect(await res.json()).toEqual({
        success: true,
        data: { items: ['node-1'] },
        meta: {
          apiVersion: 1,
          requestId,
          nextCursor: 'cursor-2',
        },
      });
    });

    it('omits nextCursor from meta when undefined and preserves null nextCursor', async () => {
      mockVerifyCliToken.mockResolvedValue(makeCredential());

      const withoutCursor = await handleCliRequest(
        new Request('http://localhost/api/cli/v1/session', {
          headers: { authorization: `Bearer ${VALID_TOKEN}` },
        }),
        () => ({ data: { ok: true } })
      );
      const body1 = (await withoutCursor.json()) as { meta: Record<string, unknown> };
      expect('nextCursor' in body1.meta).toBe(false);

      const withNullCursor = await handleCliRequest(
        new Request('http://localhost/api/cli/v1/session', {
          headers: { authorization: `Bearer ${VALID_TOKEN}` },
        }),
        () => ({ data: { items: [] }, nextCursor: null })
      );
      const body2 = (await withNullCursor.json()) as { meta: Record<string, unknown> };
      expect(body2.meta.nextCursor).toBeNull();
    });

    it('formats CliError without logging an internal error', async () => {
      mockVerifyCliToken.mockResolvedValueOnce(makeCredential());

      const res = await handleCliRequest(
        new Request('http://localhost/api/cli/v1/session', {
          headers: { authorization: `Bearer ${VALID_TOKEN}` },
        }),
        () => {
          throw new CliError('INVALID_INPUT', 'Bad field.', ['slug']);
        }
      );

      expect(res.status).toBe(400);
      expect(mockLog.error).not.toHaveBeenCalled();
      expect(await res.json()).toMatchObject({
        success: false,
        error: {
          code: 'INVALID_INPUT',
          message: 'Bad field.',
          fields: ['slug'],
        },
      });
    });

    it('masks unexpected errors as INTERNAL_ERROR and logs the requestId', async () => {
      mockVerifyCliToken.mockResolvedValueOnce(makeCredential());

      const res = await handleCliRequest(
        new Request('http://localhost/api/cli/v1/session', {
          headers: { authorization: `Bearer ${VALID_TOKEN}` },
        }),
        () => {
          throw new Error('database secret exploded');
        }
      );

      expect(res.status).toBe(500);
      const requestId = res.headers.get('x-request-id');
      expect(mockLog.error).toHaveBeenCalledWith('CLI request failed', { requestId });
      expect(await res.json()).toEqual({
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'The request failed.',
        },
        meta: {
          apiVersion: 1,
          requestId,
        },
      });
    });
  });

  describe('handlePublicCliRequest', () => {
    it('executes unauthenticated action with custom status and validates version header', async () => {
      const okRes = await handlePublicCliRequest(
        new Request('http://localhost/api/cli/v1/device/start', { method: 'POST' }),
        () => ({ data: { userCode: 'ABCD-1234' }, status: 201 })
      );

      expect(okRes.status).toBe(201);
      expect(okRes.headers.get('cache-control')).toBe('private, no-store');
      expect(await okRes.json()).toMatchObject({
        success: true,
        data: { userCode: 'ABCD-1234' },
        meta: { apiVersion: 1 },
      });

      const badVersion = await handlePublicCliRequest(
        new Request('http://localhost/api/cli/v1/device/start', {
          method: 'POST',
          headers: { 'x-servermon-cli-version': '2' },
        }),
        () => ({ data: {} })
      );
      expect(badVersion.status).toBe(426);
      expect(await badVersion.json()).toMatchObject({
        success: false,
        error: { code: 'INCOMPATIBLE_VERSION' },
      });
    });
  });

  describe('readCliRequestBody', () => {
    it('rejects non-JSON content types and missing bodies', async () => {
      const wrongType = new Request('http://localhost/api/cli/v1/device/start', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: '{}',
      });
      await expect(readCliRequestBody(wrongType)).rejects.toMatchObject({
        code: 'INVALID_INPUT',
        message: 'Content-Type must be application/json.',
      });

      const noBody = new Request('http://localhost/api/cli/v1/device/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      });
      await expect(readCliRequestBody(noBody)).rejects.toMatchObject({
        code: 'INVALID_INPUT',
        message: 'Expected a JSON input object.',
      });
    });

    it('rejects bodies whose content-length header exceeds the limit', async () => {
      const req = new Request('http://localhost/api/cli/v1/device/start', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': '2048',
        },
        body: '{}',
      });

      await expect(readCliRequestBody(req, 1024)).rejects.toMatchObject({
        code: 'INPUT_TOO_LARGE',
        message: 'JSON input exceeds 1 KiB.',
      });
    });

    it('parses multi-chunk UTF-8 JSON payloads with content-type parameters', async () => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('{"name":"serv'));
          controller.enqueue(encoder.encode('ermon","count":3}'));
          controller.close();
        },
      });

      const req = new Request('http://localhost/api/cli/v1/device/start', {
        method: 'POST',
        headers: { 'content-type': 'Application/JSON; charset=utf-8' },
        body: stream,
        duplex: 'half',
      } as RequestInit);

      await expect(readCliRequestBody(req, 1024)).resolves.toEqual({
        name: 'servermon',
        count: 3,
      });
    });

    it('aborts and rejects streamed bodies exceeding the byte limit without content-length', async () => {
      const cancelSpy = vi.fn(async () => undefined);
      let chunkIndex = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunkIndex += 1;
          controller.enqueue(new Uint8Array(600).fill(97));
          if (chunkIndex >= 3) {
            controller.close();
          }
        },
        cancel: cancelSpy,
      });

      const req = new Request('http://localhost/api/cli/v1/device/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: stream,
        duplex: 'half',
      } as RequestInit);

      await expect(readCliRequestBody(req, 1024)).rejects.toMatchObject({
        code: 'INPUT_TOO_LARGE',
        message: 'JSON input exceeds 1 KiB.',
      });
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });

    it('rejects invalid UTF-8 sequences and malformed JSON', async () => {
      const badUtf8 = new Request('http://localhost/api/cli/v1/device/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: new Uint8Array([0xff, 0xfe, 0xfd]),
      });
      await expect(readCliRequestBody(badUtf8)).rejects.toMatchObject({
        code: 'INVALID_INPUT',
        message: 'Expected a valid UTF-8 JSON input object.',
      });

      const badJson = new Request('http://localhost/api/cli/v1/device/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"unterminated":',
      });
      await expect(readCliRequestBody(badJson)).rejects.toMatchObject({
        code: 'INVALID_INPUT',
        message: 'Expected a valid UTF-8 JSON input object.',
      });
    });
  });
});
