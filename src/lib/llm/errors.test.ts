/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const loggerMock = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => loggerMock,
}));

import { Fault, errorResponse, failure, readJson } from './errors';

function jsonRequest(
  body: BodyInit | null,
  headers: Record<string, string> = { 'content-type': 'application/json' },
  method = 'POST'
) {
  const init: RequestInit & { duplex?: 'half' } = {
    method,
    headers,
    body,
    ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
  };
  return new Request('http://localhost/api/test', init);
}

describe('LLM error utilities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Fault and failure', () => {
    it('returns Fault instances unchanged and defaults status to 400', () => {
      const defaultFault = new Fault('Bad input');
      const rateFault = new Fault('Rate limited', 429);

      expect(defaultFault.status).toBe(400);
      expect(failure(defaultFault)).toBe(defaultFault);
      expect(failure(rateFault)).toBe(rateFault);
    });

    it('formats ZodError with nested path or falls back to request for root errors', () => {
      const nested = z
        .object({ model: z.string().min(1, 'Model required') })
        .safeParse({ model: '' });
      expect(nested.success).toBe(false);
      if (!nested.success) {
        const result = failure(nested.error);
        expect(result).toBeInstanceOf(Fault);
        expect(result.status).toBe(400);
        expect(result.message).toBe('Invalid model • Model required');
      }

      const root = z.string().min(2, 'Too short').safeParse('a');
      expect(root.success).toBe(false);
      if (!root.success) {
        const result = failure(root.error);
        expect(result.status).toBe(400);
        expect(result.message).toBe('Invalid request • Too short');
      }
    });

    it('maps SyntaxError, Mongo duplicate key, and abort/timeout errors', () => {
      expect(failure(new SyntaxError('Unexpected token'))).toMatchObject({
        message: 'Invalid JSON',
        status: 400,
      });

      const duplicate = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
      expect(failure(duplicate)).toMatchObject({
        message: 'Already registered or in progress',
        status: 409,
      });

      const abortErr = new Error('aborted');
      abortErr.name = 'AbortError';
      expect(failure(abortErr)).toMatchObject({
        message: 'Request cancelled or timed out',
        status: 504,
      });

      const timeoutErr = new Error('timed out');
      timeoutErr.name = 'TimeoutError';
      expect(failure(timeoutErr)).toMatchObject({
        message: 'Request cancelled or timed out',
        status: 504,
      });
    });

    it('logs unexpected errors by name only and returns a sanitized 503 Fault', () => {
      const err = new TypeError('sensitive internal connection string');
      const result = failure(err);

      expect(result).toMatchObject({
        status: 503,
        message: 'Service unavailable. Check Ollama, the agent tunnel and database.',
      });
      expect(loggerMock.error).toHaveBeenCalledWith('LLM operation failed', { kind: 'TypeError' });

      const unknownResult = failure('raw string failure');
      expect(unknownResult.status).toBe(503);
      expect(loggerMock.error).toHaveBeenCalledWith('LLM operation failed', { kind: 'unknown' });
    });
  });

  describe('errorResponse', () => {
    it('builds no-store JSON responses with optional x-request-id and Retry-After on 429', async () => {
      const res429 = errorResponse(new Fault('Too many requests', 429), 'req-123');
      expect(res429.status).toBe(429);
      expect(res429.headers.get('cache-control')).toBe('no-store');
      expect(res429.headers.get('x-request-id')).toBe('req-123');
      expect(res429.headers.get('retry-after')).toBe('5');
      expect(await res429.json()).toEqual({ error: 'Too many requests' });

      const res400 = errorResponse(new Fault('Bad request', 400));
      expect(res400.status).toBe(400);
      expect(res400.headers.get('cache-control')).toBe('no-store');
      expect(res400.headers.get('x-request-id')).toBeNull();
      expect(res400.headers.get('retry-after')).toBeNull();
      expect(await res400.json()).toEqual({ error: 'Bad request' });
    });
  });

  describe('readJson', () => {
    it('parses single and multi-chunk JSON payloads with content-type parameters', async () => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('{"hello":'));
          controller.enqueue(encoder.encode('"world"}'));
          controller.close();
        },
      });
      const req = jsonRequest(stream, { 'content-type': 'application/json; charset=utf-8' });

      await expect(readJson(req)).resolves.toEqual({ hello: 'world' });
    });

    it('rejects non-JSON content types and requests without a body with 415', async () => {
      await expect(
        readJson(jsonRequest('{"ok":true}', { 'content-type': 'text/plain' }))
      ).rejects.toMatchObject({ status: 415, message: 'Expected JSON' });

      await expect(readJson(jsonRequest('{"ok":true}', {}))).rejects.toMatchObject({
        status: 415,
        message: 'Expected JSON',
      });

      const noBody = new Request('http://localhost/api/test', {
        method: 'GET',
        headers: { 'content-type': 'application/json' },
      });
      await expect(readJson(noBody)).rejects.toMatchObject({
        status: 415,
        message: 'Expected JSON',
      });
    });

    it('allows bodies exactly at the byte limit and rejects oversized streams with 413', async () => {
      const exactPayload = '{"a":1}';
      await expect(
        readJson(jsonRequest(exactPayload), Buffer.byteLength(exactPayload))
      ).resolves.toEqual({ a: 1 });

      const cancel = vi.fn(async () => {});
      const encoder = new TextEncoder();
      let reads = 0;
      const oversizedStream = new ReadableStream<Uint8Array>({
        pull(controller) {
          reads += 1;
          controller.enqueue(encoder.encode('123456'));
        },
        cancel,
      });
      const req = jsonRequest(oversizedStream);

      await expect(readJson(req, 5)).rejects.toMatchObject({
        status: 413,
        message: 'Request too large',
      });
      expect(reads).toBe(1);
      expect(cancel).toHaveBeenCalledTimes(1);
    });

    it('throws SyntaxError on invalid JSON bodies so failure maps it to 400', async () => {
      await expect(readJson(jsonRequest('{broken'))).rejects.toBeInstanceOf(SyntaxError);
    });
  });
});
