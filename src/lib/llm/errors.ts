import { z } from 'zod';
import { createLogger } from '@/lib/logger';
const log = createLogger('api:llm');
export class Fault extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
  }
}
export function failure(e: unknown) {
  if (e instanceof Fault) return e;
  if (e instanceof z.ZodError)
    return new Fault(
      'Invalid ' + (e.issues[0].path.join('.') || 'request') + ' • ' + e.issues[0].message
    );
  if (e instanceof SyntaxError) return new Fault('Invalid JSON');
  if (e instanceof Error && 'code' in e && e.code === 11000)
    return new Fault('Already registered or in progress', 409);
  if (e instanceof Error && ['AbortError', 'TimeoutError'].includes(e.name))
    return new Fault('Request cancelled or timed out', 504);
  log.error('LLM operation failed', { kind: e instanceof Error ? e.name : 'unknown' });
  return new Fault('Service unavailable. Check Ollama, the agent tunnel and database.', 503);
}
export function errorResponse(e: unknown, id?: string) {
  const f = failure(e);
  return Response.json(
    { error: f.message },
    {
      status: f.status,
      headers: {
        ...(id ? { 'x-request-id': id } : {}),
        ...(f.status === 429 ? { 'Retry-After': '5' } : {}),
        'Cache-Control': 'no-store',
      },
    }
  );
}
export async function readJson(req: Request, limit = 5 * 1024 * 1024) {
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' || !req.body)
    throw new Fault('Expected JSON', 415);
  const reader = req.body.getReader();
  let n = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((n += value.length) > limit) {
      void reader.cancel();
      throw new Fault('Request too large', 413);
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString()) as unknown;
}
