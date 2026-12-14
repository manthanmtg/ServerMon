/** @vitest-environment node */
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { endpoint, instance, type Instance } from './contract';
import { chatControl, startChat } from './playground';
import { store } from './store';

const background = vi.hoisted(() => ({ tasks: [] as Promise<unknown>[], infer: vi.fn() }));
vi.mock('next/server', () => ({ after: (p: Promise<unknown>) => background.tasks.push(p) }));
vi.mock('@/lib/db', () => ({ default: async () => mongoose }));
vi.mock('./gateway', () => ({ inference: background.infer }));

const uri = process.env.LLM_TEST_MONGO_URI;
describe.skipIf(!uri)('Playground background generation', () => {
  const owner = randomUUID();
  const host: Instance = {
    ...instance.parse({ serverId: 'hub', port: 11434, name: 'Test' }),
    provider: 'ollama',
    _id: randomUUID(),
    models: [
      {
        name: 'fixture',
        loaded: true,
        digest: 'test',
        size: 1,
        modified: '',
        capabilities: ['completion'],
      },
    ],
  };
  const route = {
    ...endpoint.parse({
      name: 'Fixture',
      slug: 'test',
      alias: 'test',
      model: 'fixture',
      instanceId: host._id,
      owner,
    }),
    _id: randomUUID(),
    created: 0,
  };
  const body = {
    model: 'test',
    stream: true,
    messages: [
      { role: 'system', content: 'secret instructions' },
      { role: 'user', content: 'private question' },
    ],
  };
  const start = (previous: string | null = null) =>
    startChat(owner, 'test', host, route, body, previous);
  const control = (operation = 'read', run: string | null = null, user = owner) =>
    chatControl(user, 'inference', { operation, run, target: route._id });
  beforeAll(async () => {
    if (!uri || !/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/servermon_llm_[a-z_]+_test$/.test(uri))
      throw new Error(
        'Set LLM_TEST_MONGO_URI to a disposable localhost servermon_llm_*_test database.'
      );
    vi.stubEnv('JWT_SECRET', randomUUID());
    await mongoose.connect(uri);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await mongoose.disconnect();
  });
  it('isolates and restores a completed reply, rejects duplicate starts and fences stale clears', async () => {
    background.infer.mockImplementation(async () =>
      Response.json({
        message: { content: 'private answer' },
        done: true,
        servermon: { tokens: 5 },
      })
    );
    const { run } = await start();
    await Promise.all(background.tasks);
    expect(await control()).toMatchObject({
      run,
      running: false,
      history: [{ role: 'user', content: 'private question' }],
      answer: { content: 'private answer', metrics: { tokens: 5 } },
    });
    const { conversations } = await store();
    expect(JSON.stringify(await conversations.findOne({ run }))).not.toMatch(
      /private question|private answer|secret instructions/
    );
    expect((await control('read', null, randomUUID())).run).toBeNull();
    await control('clear', run, randomUUID());
    await expect(start()).rejects.toMatchObject({ code: 11000 });
    expect(background.infer).toHaveBeenCalledTimes(1);
    const next = await start(run);
    await Promise.all(background.tasks);
    await expect(control('clear', run)).rejects.toMatchObject({ status: 409 });
    await control('clear', next.run);
  });
  it.each(['stop', 'clear'])('handles %s while the provider is active', async (operation) => {
    let signal: AbortSignal | undefined;
    background.infer.mockImplementationOnce(async (_i, _e, _body, _embed, s: AbortSignal) => {
      signal = s;
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('{"message":{"content":"partial"}}\n'));
            s.addEventListener('abort', () => c.error(new Error('cancelled')), { once: true });
          },
        })
      );
    });
    const { run } = await start();
    await vi.waitFor(async () => expect((await control()).answer?.content).toBe('partial'));
    await control(operation, run);
    await Promise.all(background.tasks);
    expect(signal?.aborted).toBe(true);
    if (operation === 'stop') {
      expect(await control()).toMatchObject({
        running: false,
        answer: { partial: true, content: 'partial' },
        error: 'Generation stopped.',
      });
      await control('clear', run);
    }
    expect((await control()).run).toBeNull();
  });
});
