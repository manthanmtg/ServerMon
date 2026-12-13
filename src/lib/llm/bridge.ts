import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { instance, serviceOps, target } from './contract';
import { control, observe } from './host';
import { Fault, failure } from './errors';
const methods = {
  version: 'GET',
  tags: 'GET',
  ps: 'GET',
  show: 'POST',
  pull: 'POST',
  copy: 'POST',
  create: 'POST',
  delete: 'DELETE',
  chat: 'POST',
  generate: 'POST',
  embed: 'POST',
} as const;
const operation = z.object({
  port: target.shape.port,
  action: z.enum([...Object.keys(methods), 'observe', ...serviceOps]),
  payload: z.record(z.string(), z.unknown()).optional(),
  id: z.uuid(),
});
export type Operation = {
  port: number;
  action: keyof typeof methods | 'observe' | (typeof serviceOps)[number];
  payload?: Record<string, unknown>;
  id: string;
};
export function checkPort(port: number) {
  if (!(process.env.SERVERMON_OLLAMA_PORTS || '11434').split(',').map(Number).includes(port))
    throw new Fault('Add this port to SERVERMON_OLLAMA_PORTS on the target host', 403);
}
export async function local(request: Operation, signal: AbortSignal) {
  const { port, action, payload, id } = request;
  checkPort(port);
  if (action === 'observe') return Response.json(await observe(port));
  if (!(action in methods)) {
    const config = instance.parse({ ...payload, port });
    // Management continues to a safe checkpoint if the observer disconnects.
    return new Response(
      new ReadableStream({
        start(c) {
          const send = (value: unknown) => {
            if (c.desiredSize != null)
              c.enqueue(new TextEncoder().encode(JSON.stringify(value) + '\n'));
          };
          void control(action as (typeof serviceOps)[number], config, (status) => send({ status }))
            .then(
              () => send({ status: 'success' }),
              (err) => send({ status: failure(err).message })
            )
            .finally(() => {
              if (c.desiredSize != null) c.close();
            });
        },
      }),
      { headers: { 'content-type': 'application/x-ndjson' } }
    );
  }
  return fetch('http://127.0.0.1:' + port + '/api/' + action, {
    method: methods[action as keyof typeof methods],
    signal,
    redirect: 'error',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'x-request-id': id },
    body: payload ? JSON.stringify(payload) : undefined,
  });
}
function signature(body: string, key: string) {
  return createHmac('sha256', key)
    .update('llm:v1:' + body)
    .digest('hex');
}
export function signedRequest(op: Operation, key: string) {
  const body = JSON.stringify({ op, nonce: randomUUID(), at: Date.now() });
  return {
    method: 'POST',
    body,
    headers: { 'x-llm-signature': signature(body, key), 'content-type': 'application/json' },
  };
}
const recent = new Map<string, number>();
export async function handleBridge(req: IncomingMessage, res: ServerResponse, key: string) {
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  try {
    if (
      req.method !== 'POST' ||
      req.url !== '/llm' ||
      !key ||
      typeof req.headers['x-llm-signature'] !== 'string'
    )
      throw new Fault('Forbidden', 403);
    const chunks: Buffer[] = [];
    let n = 0;
    for await (const chunk of req) {
      if ((n += chunk.length) > 8 * 1024 * 1024) throw new Fault('Payload too large', 413);
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks).toString();
    const sig = Buffer.from(req.headers['x-llm-signature']);
    if (sig.length !== 64 || !timingSafeEqual(sig, Buffer.from(signature(body, key))))
      throw new Fault('Forbidden', 403);
    const { nonce, at, op } = z
      .object({ nonce: z.uuid(), at: z.number(), op: operation })
      .parse(JSON.parse(body));
    const now = Date.now();
    for (const [id, t] of recent) if (t < now - 30000) recent.delete(id);
    if (Math.abs(at - now) > 30000 || recent.has(nonce)) throw new Fault('Expired request', 403);
    recent.set(nonce, at);
    const upstream = await local(
      op as Operation,
      AbortSignal.any([controller.signal, AbortSignal.timeout(3600000)])
    );
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
    });
    if (upstream.body)
      await pipeline(
        Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream),
        res
      );
    else res.end();
  } catch (e) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const f = failure(e);
    res.writeHead(f.status);
    res.end(JSON.stringify({ error: f.message }));
  }
}
