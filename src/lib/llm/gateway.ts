import { randomUUID } from 'node:crypto';
import { type Endpoint, type Instance, type Stats } from './contract';
import { authorize, hashKey, prepare } from './policy';
import { checked, frames, hasOutput, provider, stats, type Frame } from './provider';
import { record, quota, store } from './store';
import { acquire } from './queue';
import { Fault, errorResponse, failure, readJson } from './errors';

type NativeToolCall = NonNullable<NonNullable<Frame['message']>['tool_calls']>[number];

interface OpenAIToolCall {
  index: number;
  type: 'function';
  id: string;
  function: { name: string; arguments: string };
}

type EmbeddingFrame = Frame & { embeddings: number[][] };

function isEmbeddingFrame(value: unknown): value is EmbeddingFrame {
  return (
    typeof value === 'object' &&
    value !== null &&
    'embeddings' in value &&
    Array.isArray(value.embeddings) &&
    value.embeddings.every((row) => Array.isArray(row) && row.every((n) => typeof n === 'number'))
  );
}

function usage(f: Frame) {
  if (f.prompt_eval_count == null) return;
  return {
    prompt_tokens: f.prompt_eval_count,
    completion_tokens: f.eval_count,
    total_tokens: f.prompt_eval_count + (f.eval_count ?? 0),
  };
}
function chunks(alias: string, id: string, stream: boolean, native: boolean) {
  const meta = {
    id: 'chatcmpl-' + id,
    model: alias,
    created: Math.floor(Date.now() / 1000),
    object: stream ? 'chat.completion.chunk' : 'chat.completion',
  };
  let content = '',
    thinking = '',
    index = 0,
    first = true;
  const nativeCalls: NativeToolCall[] = [];
  const openAiCalls: OpenAIToolCall[] = [];
  return (frame: Frame, metrics?: Stats) => {
    const m = frame.message;
    if (native) {
      if (!stream) {
        content += m?.content ?? '';
        thinking += m?.thinking ?? '';
        nativeCalls.push(...(m?.tool_calls ?? []));
      }
      return {
        ...frame,
        model: alias,
        ...(!stream
          ? {
              message: {
                role: 'assistant',
                content,
                thinking: thinking || undefined,
                tool_calls: nativeCalls.length ? nativeCalls : undefined,
              },
            }
          : {}),
        ...(metrics ? { servermon: metrics } : {}),
      };
    }
    const tools: OpenAIToolCall[] | undefined = m?.tool_calls?.map((t) => ({
      index,
      type: 'function',
      id: 'call_' + id + '_' + index++,
      function: { name: t.function.name, arguments: JSON.stringify(t.function.arguments) },
    }));
    if (!stream) {
      content += m?.content ?? '';
      thinking += m?.thinking ?? '';
      openAiCalls.push(...(tools ?? []));
    }
    const msg = {
      role: first || !stream ? 'assistant' : undefined,
      content: stream ? m?.content : content,
      reasoning_content: stream ? m?.thinking : thinking || undefined,
      tool_calls: stream ? tools : openAiCalls.length ? openAiCalls : undefined,
    };
    first = false;
    return {
      ...meta,
      choices: [
        {
          index: 0,
          [stream ? 'delta' : 'message']: msg,
          finish_reason: frame.done
            ? index
              ? 'tool_calls'
              : frame.done_reason === 'length'
                ? 'length'
                : 'stop'
            : null,
        },
      ],
      usage: frame.done ? usage(frame) : undefined,
    };
  };
}
type ChunkOutput = ReturnType<ReturnType<typeof chunks>>;

function outputStream(
  source: AsyncGenerator<ChunkOutput>,
  native: boolean,
  cancel: () => void,
  signal: AbortSignal
) {
  const encoder = new TextEncoder();
  let closed = false;
  return new ReadableStream<Uint8Array>({
    start(c) {
      signal.addEventListener(
        'abort',
        () => {
          if (!closed) {
            closed = true;
            c.error(
              signal.reason?.name === 'TimeoutError'
                ? new Fault('Generation reached the configured time limit.', 504)
                : new Fault('Generation stopped.', 499)
            );
            void source.return(undefined).catch(() => {});
          }
        },
        { once: true }
      );
    },
    async pull(controller) {
      try {
        const result = await source.next();
        if (closed) return;
        if (result.done) {
          closed = true;
          if (!native) controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
          return;
        }
        const json = JSON.stringify(result.value);
        controller.enqueue(encoder.encode(native ? json + '\n' : 'data: ' + json + '\n\n'));
      } catch (e) {
        if (!closed) {
          closed = true;
          controller.error(e);
        }
      }
    },
    async cancel() {
      closed = true;
      cancel();
      await source.return(undefined).catch(() => {});
    },
  });
}
export async function inference(
  i: Instance,
  e: Endpoint,
  body: unknown,
  embedding: boolean,
  signal: AbortSignal,
  actor: string,
  id: string = randomUUID(),
  internal = false
) {
  const start = Date.now();
  const request = prepare(i, e, body, embedding);
  const metrics: Stats = {};
  const controller = new AbortController();
  const stop = AbortSignal.any([
    controller.signal,
    signal,
    AbortSignal.timeout(1000 * Math.min(i.timeout, e.timeout)),
  ]);
  const native = internal || e.protocol === 'native';
  const headers = {
    'x-request-id': id,
    'cache-control': 'no-store, no-transform',
    'x-accel-buffering': 'no',
  };
  let release: (() => void) | undefined,
    finished = false;
  const finish = async (status: number, error?: string) => {
    if (finished) return;
    finished = true;
    release?.();
    metrics.duration = Date.now() - start;
    await record({
      ...metrics,
      _id: id,
      actor,
      action: internal ? 'playground' : 'gateway',
      model: e.model,
      instanceId: i._id,
      endpointId: e._id,
      status,
      error,
    }).catch(failure);
  };
  try {
    release = await acquire(i, stop, e);
    metrics.wait = Date.now() - start;
    stop.throwIfAborted();
    stop.addEventListener(
      'abort',
      () => void finish(signal.aborted || controller.signal.aborted ? 499 : 504, 'Interrupted'),
      { once: true }
    );
    const res = await checked(
      await provider(i).infer(embedding ? 'embed' : 'chat', request.payload, stop, id)
    );
    if (embedding) {
      const data: unknown = await res.json();
      if (!isEmbeddingFrame(data)) throw new Fault('Invalid embeddings', 502);
      Object.assign(metrics, stats(data));
      await finish(200);
      return Response.json(
        native
          ? { ...data, model: e.alias }
          : {
              object: 'list',
              model: e.alias,
              data: data.embeddings.map((values, index) => ({
                object: 'embedding',
                index,
                embedding: request.base64
                  ? Buffer.from(Float32Array.from(values).buffer).toString('base64')
                  : values,
              })),
              usage: usage(data),
            },
        { headers }
      );
    }
    const convert = chunks(e.alias, id, request.stream, native);
    async function* generate() {
      try {
        for await (const frame of frames(res)) {
          if (hasOutput(frame) && metrics.ttft == null) metrics.ttft = Date.now() - start;
          if (frame.done) {
            Object.assign(metrics, stats(frame));
            await finish(200);
            yield convert(frame, internal ? metrics : undefined);
            return;
          }
          const chunk = convert(frame);
          if (request.stream) yield chunk;
        }
        throw new Fault('Provider stream ended early', 502);
      } catch (err) {
        const f = stop.aborted
          ? new Fault(
              'Generation interrupted',
              signal.aborted || controller.signal.aborted ? 499 : 504
            )
          : failure(err);
        await finish(f.status, f.message);
        throw f;
      } finally {
        await finish(499, 'Disconnected');
      }
    }
    if (!request.stream) {
      for await (const item of generate()) return Response.json(item, { headers });
      throw new Fault('No output', 502);
    }
    return new Response(
      outputStream(generate(), native, () => controller.abort(), stop),
      {
        headers: {
          ...headers,
          'content-type': native ? 'application/x-ndjson' : 'text/event-stream',
        },
      }
    );
  } catch (err) {
    const f = stop.aborted
      ? new Fault('Generation interrupted', signal.aborted || controller.signal.aborted ? 499 : 504)
      : failure(err);
    await finish(f.status, f.message);
    throw f;
  }
}
export async function gateway(req: Request, slug: string, path: string) {
  const id = randomUUID();
  try {
    const { endpoints, instances, keys } = await store();
    const e = await endpoints.findOne({ slug });
    if (!e) throw new Fault('Endpoint not found', 404);
    const routes: Record<string, string> =
      e.protocol === 'native'
        ? { 'api/chat': 'chat', 'api/embed': 'embeddings' }
        : { 'v1/models': 'models', 'v1/chat/completions': 'chat', 'v1/embeddings': 'embeddings' };
    if (!Object.hasOwn(routes, path) || req.method !== (routes[path] === 'models' ? 'GET' : 'POST'))
      throw new Fault('Route not found', 404);
    const token = req.headers
      .get('authorization')
      ?.match(/^Bearer (smllm_[a-zA-Z0-9_-]{43})$/i)?.[1];
    if (!token) throw new Fault('Bearer key required', 401);
    const key = await keys.findOne({ hash: hashKey(token) });
    authorize(
      key,
      e,
      routes[path],
      process.env.SERVERMON_LLM_TRUST_PROXY === '1' ? (req.headers.get('x-real-ip') ?? '') : ''
    );
    if (!e.enabled) throw new Fault('Endpoint disabled', 503);
    if (!(await quota(e._id, e.rpm, e.daily))) throw new Fault('Endpoint quota exceeded', 429);
    await keys.updateOne({ _id: key!._id }, { $set: { used: Date.now() } });
    if (routes[path] === 'models')
      return Response.json(
        {
          object: 'list',
          data: [
            {
              id: e.alias,
              object: 'model',
              owned_by: 'servermon',
              created: Math.floor(e.created / 1000),
            },
          ],
        },
        { headers: { 'x-request-id': id, 'cache-control': 'no-store' } }
      );
    const i = await instances.findOne({ _id: e.instanceId });
    if (!i) throw new Fault('Instance unavailable', 503);
    return await inference(
      i,
      e,
      await readJson(req),
      routes[path] === 'embeddings',
      req.signal,
      'key-' + key!._id.slice(0, 8),
      id
    );
  } catch (e) {
    return errorResponse(e, id);
  }
}
