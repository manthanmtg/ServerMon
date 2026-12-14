import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { z } from 'zod';
import type { Access, ChatMessage, ChatSnapshot, Endpoint, Instance } from './contract';
import { Fault, failure } from './errors';
import { inference } from './gateway';
import { prepare } from './policy';
import { frames } from './provider';
import { store } from './store';

export type Conversation = {
  _id: string;
  run: string;
  running: boolean;
  updated: number;
  started?: number;
  history: string;
  answer: string;
  error: string;
};

const controllers = new Map<string, AbortController>();
const staleMs = 45_000;
const stopped = 'Generation stopped.';

function key() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Fault('Configure JWT_SECRET for Playground history.', 503);
  return createHash('sha256').update('servermon/llm/playground/v1\0').update(secret).digest();
}

// Bind each encrypted field to its owner, target and generation.
function seal(value: unknown, aad: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
function open<T>(encoded: string, aad: string): T {
  const data = Buffer.from(encoded, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(aad));
  cipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString());
}

const control = z.object({
  target: z.string().min(1).max(196),
  run: z.uuid().nullable(),
  operation: z.enum(['read', 'stop', 'clear']),
});
export async function chatControl(
  userId: string,
  role: Access,
  data: unknown
): Promise<ChatSnapshot> {
  const { target, run, operation } = control.parse(data);
  if (role === 'viewer' || (role === 'inference' && !z.uuid().safeParse(target).success))
    throw new Fault('Insufficient permissions', 403);
  const { conversations } = await store();
  const _id = userId + ':' + target;
  const empty = { run: null, running: false, history: [], error: '' };
  if (operation === 'clear') {
    if (run) {
      const result = await conversations.deleteOne({ _id, run });
      if (
        !result.deletedCount &&
        (await conversations.findOne({ _id }, { projection: { _id: 1 } }))
      )
        throw new Fault('Conversation changed. Refresh before clearing.', 409);
      if (result.deletedCount) controllers.get(run)?.abort();
    }
    return empty;
  }
  if (operation === 'stop' && run) {
    const result = await conversations.updateOne(
      { _id, run, running: true },
      { $set: { running: false, error: stopped } }
    );
    if (result.matchedCount) controllers.get(run)?.abort();
  }
  const read = () => conversations.findOne({ _id }, run ? { projection: { history: 0 } } : {});
  let doc = await read();
  if (doc?.running && Date.now() - doc.updated > staleMs) {
    await conversations.updateOne(
      { _id, run: doc.run, updated: doc.updated, running: true },
      {
        $set: {
          running: false,
          error: 'Generation interrupted on the server. Partial reply preserved.',
        },
      }
    );
    doc = await read();
  }
  if (!doc) return empty;
  if (run && run !== doc.run) doc = await conversations.findOne({ _id });
  if (!doc) return empty;
  const aad = _id + ':' + doc.run;
  try {
    return {
      run: doc.run,
      started: doc.started,
      running: doc.running,
      error: doc.error,
      history: doc.history ? open<ChatMessage[]>(doc.history, aad + ':history') : undefined,
      answer: open<ChatMessage>(doc.answer, aad + ':answer'),
    };
  } catch {
    return {
      run: doc.run,
      started: doc.started,
      running: doc.running,
      error: 'Cannot decrypt this conversation. Restore the previous JWT_SECRET or clear the chat.',
    };
  }
}

export async function startChat(
  userId: string,
  actor: string,
  i: Instance,
  e: Endpoint,
  body: unknown,
  previous: string | null,
  kind?: string
) {
  prepare(i, e, body, false);
  const history: ChatMessage[] = kind
    ? [{ role: 'user', content: kind }]
    : z
        .object({
          messages: z.array(
            z.object({ role: z.enum(['system', 'assistant', 'user']), content: z.string() })
          ),
        })
        .parse(body)
        .messages.flatMap((m) =>
          m.role === 'system' ? [] : [{ role: m.role, content: m.content }]
        );
  const target = e._id.startsWith('direct-') ? i._id + e.model : e._id;
  const _id = userId + ':' + target;
  const run = randomUUID();
  const aad = _id + ':' + run;
  const { conversations } = await store();
  const answer: ChatMessage = { role: 'assistant', content: '', partial: true };
  const doc: Conversation = {
    _id,
    run,
    running: true,
    updated: Date.now(),
    started: Date.now(),
    error: '',
    history: seal(history, aad + ':history'),
    answer: seal(answer, aad + ':answer'),
  };
  // Only the client holding the latest completed generation can advance this thread.
  if (previous) {
    const result = await conversations.replaceOne({ _id, run: previous, running: false }, doc);
    if (!result.matchedCount)
      throw new Fault('Conversation changed. Reconnecting to the latest reply.', 409);
  } else await conversations.insertOne(doc);
  const ctrl = new AbortController();
  controllers.set(run, ctrl);
  const filter = { _id, run, running: true };
  async function write(fields: Partial<Conversation>) {
    const result = await conversations.updateOne(filter, {
      $set: { ...fields, updated: Date.now() },
    });
    if (!result.matchedCount) ctrl.abort();
  }
  async function generate() {
    // Check for cancellation from another process even while waiting for the first token.
    const timer = setInterval(() => void write({}).catch(failure), 2000);
    let error = '',
      last = 0;
    try {
      const response = await inference(i, e, body, false, ctrl.signal, actor, run, true);
      for await (const frame of frames(response)) {
        if (ctrl.signal.aborted) break;
        const m = frame.message;
        answer.content += m?.content ?? '';
        if (m?.thinking) answer.thinking = (answer.thinking ?? '') + m.thinking;
        if (m?.tool_calls) answer.tools = [...(answer.tools ?? []), ...m.tool_calls];
        if (frame.done) {
          answer.metrics = frame.servermon;
          answer.partial = false;
          break;
        }
        if (Date.now() - last >= 350) {
          const encoded = seal(answer, aad + ':answer');
          if (encoded.length > 6 * 1024 * 1024)
            throw new Fault('Reply exceeds Playground storage limit.', 413);
          await write({ answer: encoded });
          last = Date.now();
        }
      }
      if (answer.partial) throw new Fault('Provider stream ended early', 502);
    } catch (err) {
      error = ctrl.signal.aborted ? stopped : failure(err).message;
    } finally {
      clearInterval(timer);
      controllers.delete(run);
      const encoded = seal(answer, aad + ':answer');
      await write(
        encoded.length > 6 * 1024 * 1024
          ? { running: false, error: 'Reply exceeds Playground storage limit.' }
          : { answer: encoded, running: false, error }
      );
    }
  }
  after(generate().catch(failure));
  return { run };
}
