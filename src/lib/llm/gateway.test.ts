/** @vitest-environment node */
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { gateway } from './gateway';
import {
  instance,
  endpoint,
  compatibility,
  tag,
  type Instance,
  type Key,
  type Endpoint,
} from './contract';
import { provider, frames, hasOutput, rate } from './provider';
import { handleBridge, signedRequest, checkPort } from './bridge';
import { hashKey, issueKey, prepare, authorize } from './policy';
import { active, acquire } from './queue';
import { reconcile } from './jobs';
const mocks = vi.hoisted(() => ({
  record: vi.fn(async () => {}),
  updateMany: vi.fn(),
  quota: vi.fn(async () => true),
}));
vi.mock('./store', () => ({
  ...mocks,
  store: async () => ({
    jobs: { updateMany: mocks.updateMany },
    instances: { findOne: async () => host },
    endpoints: { findOne: async () => route },
    keys: {
      findOne: async ({ hash }: { hash: string }) => (hash === issued.hash ? key : null),
      updateOne: vi.fn(),
    },
  }),
}));
const issued = issueKey();
const id = randomUUID();
const route: Endpoint = {
  ...endpoint.parse({
    name: 'Chat',
    owner: 'admin',
    slug: 'chat',
    alias: 'public',
    model: 'fixture:1',
    instanceId: id,
  }),
  _id: randomUUID(),
  created: Date.now(),
};
const key: Key = {
  _id: randomUUID(),
  prefix: issued.prefix,
  endpointId: route._id,
  scope: 'all',
  name: 'Test',
  created: 0,
};
let host: Instance, wire: Record<string, unknown>;
let reject = false;
const input = { model: 'public', messages: [{ role: 'user', content: 'private prompt' }] };
const servers: Server[] = [];
async function listen(s: Server) {
  servers.push(s);
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const addr = s.address();
  if (!addr || typeof addr === 'string') throw new Error();
  return addr.port;
}
beforeAll(async () => {
  const port = await listen(
    createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      wire = raw ? JSON.parse(raw) : {};
      const json = (d: unknown) => res.end(JSON.stringify(d));
      if (req.url === '/api/version') return json({ version: 'test' });
      if (req.url === '/api/tags')
        return json({ models: [{ name: 'fixture:1', size: 1200, digest: 'test' }] });
      if (req.url === '/api/ps') return json({ models: [{ name: 'fixture:1', size_vram: 900 }] });
      if (req.url === '/api/show')
        return json({
          capabilities: ['completion', 'embedding'],
          model_info: { 'general.architecture': 'x', 'x.context_length': 4096 },
        });
      if (req.url === '/api/embed') return json({ embeddings: [[0, 1]], prompt_eval_count: 2 });
      if (req.url === '/api/delete' && req.method === 'DELETE') return json({ ok: true });
      if (req.url === '/api/pull') {
        res.write('{"digest":"a","total":10,"completed":4}\n');
        return;
      }
      if (reject) {
        res.writeHead(503);
        return json({ error: 'hidden data' });
      }
      res.write('{"message":{"content":""}}\n{"mess');
      res.end(
        'age":{"content":"Hi"}}\n{"done":true,"eval_count":2,"eval_duration":100000000,"prompt_eval_count":1}'
      );
    })
  );
  vi.stubEnv('SERVERMON_OLLAMA_PORTS', String(port));
  const config = instance.parse({ serverId: 'hub', name: 'fixture', port });
  host = { ...config, provider: 'ollama', _id: id, models: await provider(config).inventory() };
});
afterAll(() => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  vi.unstubAllEnvs();
});
function call(path: string, body?: unknown, token = issued.secret) {
  return gateway(
    new Request('http://localhost/', {
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    }),
    route.slug,
    path
  );
}
describe('Ollama provider and restricted gateway', () => {
  it('maps health, metadata, loaded memory and sizing', async () => {
    expect(await provider(host).health()).toBe('test');
    expect(host.models[0]).toMatchObject({ context: 4096, loaded: true, vram: 900 });
    expect(compatibility(host.models[0], host).estimate).toBeGreaterThan(1200);
    expect(rate(12, 3000000000)).toBe(4);
    expect(rate(12, 0)).toBeUndefined();
    expect(hasOutput({ message: { content: '' } })).toBe(false);
  });
  it('restricts ports and rejects URLs, traversal and remote models', () => {
    expect(() => checkPort(80)).toThrow();
    for (const x of ['https://internal', '../x', 'host:8080/test', 'test:cloud'])
      expect(tag.safeParse(x).success).toBe(false);
  });
  it('checks key digest, scope, revocation, expiry, endpoint and trusted networks', async () => {
    expect(issued.hash).toEqual(hashKey(issued.secret));
    expect(issued.hash).not.toContain(issued.secret);
    expect((await call('v1/models', undefined, issueKey().secret)).status).toBe(401);
    for (const change of [
      { scope: 'chat' as const },
      { endpointId: 'other' },
      { revoked: Date.now() },
      { expires: new Date(0).toISOString() },
    ])
      expect(() => authorize({ ...key, ...change }, route, 'models', '')).toThrow();
    expect(() => authorize(key, { ...route, ips: ['10.0.0.0/8'] }, 'chat', '127.0.0.1')).toThrow();
    expect((await call('v1/models')).status).toBe(200);
    expect((await call('api/delete', input)).status).toBe(404);
  });
  it('enforces overrides, limits and capabilities', async () => {
    expect((await call('v1/chat/completions', { ...input, model: 'other' })).status).toBe(403);
    expect(() => prepare(host, route, { ...input, num_ctx: 512 }, false)).toThrow('override');
    expect(() => prepare(host, route, { ...input, max_tokens: 2000 }, false)).toThrow('limits');
    expect(() =>
      prepare(
        host,
        route,
        { ...input, messages: [{ role: 'user', content: '', images: ['YWJj'] }] },
        false
      )
    ).toThrow('Images');
    mocks.quota.mockResolvedValueOnce(false);
    expect((await call('v1/chat/completions', input)).status).toBe(429);
  });
  it('translates split NDJSON to SSE and JSON, preserving alias and usage', async () => {
    const response = await call('v1/chat/completions', { ...input, stream: true });
    const s = await response.text();
    expect(s).toContain('data: [DONE]');
    expect(s).toContain('"content":"Hi"');
    expect(s).not.toContain('fixture:1');
    expect(wire).toMatchObject({
      model: 'fixture:1',
      options: { num_ctx: 4096, num_predict: 1024 },
    });
    const json = await (await call('v1/chat/completions', input)).json();
    expect(json.choices[0].message.content).toBe('Hi');
    expect(json.usage.total_tokens).toBe(3);
    expect(JSON.stringify(mocks.record.mock.calls)).not.toMatch(/private prompt|smllm_|"Hi"/);
    expect(active()).toEqual({});
  });
  it('assembles a complete non-streaming native reply and rejects management paths', async () => {
    route.protocol = 'native';
    try {
      const r = await call('api/chat', input);
      expect((await r.json()).message.content).toBe('Hi');
      expect((await call('api/pull', input)).status).toBe(404);
    } finally {
      route.protocol = 'openai';
    }
  });
  it('supports embeddings and propagates provider status without raw errors', async () => {
    const result = await call('v1/embeddings', { model: 'public', input: 'test' });
    expect((await result.json()).data[0].embedding).toEqual([0, 1]);
    reject = true;
    const bad = await call('v1/chat/completions', input);
    reject = false;
    expect(bad.status).toBe(503);
    expect(await bad.text()).not.toContain('hidden data');
  });
  it('shares capacity across endpoints, cancels queued work and reserves host memory', async () => {
    const abort = new AbortController();
    const i = { ...host, queue: 1 };
    const release = await acquire(i, abort.signal, route);
    const waiting = acquire(i, abort.signal, { ...route, _id: randomUUID() });
    await expect(acquire(i, abort.signal, route)).rejects.toMatchObject({ status: 429 });
    abort.abort();
    await expect(waiting).rejects.toThrow('Queue wait');
    release();
    expect(active()).toEqual({});
    expect(() => acquire({ ...i, maintenance: true }, new AbortController().signal)).toThrow(
      'maintenance'
    );
  });
  it('authenticates the loopback agent, blocks replays and streams over the forwarding listener', async () => {
    const token = randomUUID();
    const port = await listen(createServer((req, res) => void handleBridge(req, res, token)));
    const url = 'http://127.0.0.1:' + port + '/llm';
    const signed = signedRequest(
      { port: host.port, action: 'chat', payload: input, id: randomUUID() },
      token
    );
    expect((await fetch(url, { ...signed, body: signed.body + ' ' })).status).toBe(403);
    const r = await fetch(url, signed);
    expect(await r.text()).toContain('Hi');
    expect((await fetch(url, signed)).status).toBe(403);
  });
  it('parses partial pull progress, cancels upstream and supports deletion', async () => {
    const manage = provider(host).manage!;
    const c = new AbortController();
    const stream = frames(await manage('pull', { model: 'fixture' }, c.signal));
    expect((await stream.next()).value).toMatchObject({ completed: 4 });
    c.abort();
    await expect(stream.next()).rejects.toThrow();
    expect((await manage('delete', { model: 'fixture' }, new AbortController().signal)).ok).toBe(
      true
    );
  });
  it('enforces idle deadlines, aborts active frames on signal, and interrupts work on process restart', async () => {
    const stream = frames(new Response(new ReadableStream()), 10);
    await expect(stream.next()).rejects.toMatchObject({ status: 504 });
    const abort = new AbortController();
    const pending = frames(new Response(new ReadableStream()), 60000, abort.signal);
    const next = pending.next();
    abort.abort();
    await expect(next).rejects.toThrow();
    await reconcile();
    expect(mocks.updateMany).toHaveBeenCalledWith(
      { state: { $in: ['running', 'cancelling'] } },
      expect.objectContaining({ $unset: { lock: '' } })
    );
  });
});
