/** @vitest-environment node */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  endpoint,
  instance,
  type Endpoint,
  type Instance,
  type Inventory,
  type Key,
} from './contract';
import { Fault } from './errors';
import { authorize, hashKey, issueKey, prepare } from './policy';

function makeModel(overrides: Partial<Inventory> = {}): Inventory {
  return {
    name: 'llama3:8b',
    digest: 'sha256:abc',
    size: 4096,
    modified: '2026-01-01T00:00:00Z',
    capabilities: ['completion'],
    context: 8192,
    loaded: true,
    ...overrides,
  };
}

function makeFixture(
  modelOverrides: Partial<Inventory> = {},
  endpointOverrides: Partial<Endpoint> = {},
  instanceOverrides: Partial<Instance> = {}
) {
  const instanceId = randomUUID();
  const baseInstance: Instance = {
    ...instance.parse({ serverId: 'hub', name: 'local', port: 11434, context: 4096, output: 1024 }),
    _id: instanceId,
    provider: 'ollama',
    models: [makeModel(modelOverrides)],
    ...instanceOverrides,
  };
  const baseEndpoint: Endpoint = {
    ...endpoint.parse({
      name: 'Chat Endpoint',
      owner: 'admin',
      slug: 'chat',
      alias: 'public-chat',
      model: 'llama3:8b',
      instanceId,
      context: 4096,
      output: 1024,
      temperature: 0.5,
    }),
    _id: randomUUID(),
    created: Date.now(),
    ...endpointOverrides,
  };
  const baseKey: Key = {
    _id: randomUUID(),
    name: 'Primary',
    prefix: 'smllm_12345678',
    endpointId: baseEndpoint._id,
    scope: 'all',
    created: Date.now(),
  };
  return { inst: baseInstance, ep: baseEndpoint, key: baseKey };
}

function prepareChat(inst: Instance, ep: Endpoint, body: unknown) {
  const prepared = prepare(inst, ep, body, false);
  if (!('messages' in prepared.payload)) {
    throw new Error('Expected chat payload');
  }
  return { ...prepared, payload: prepared.payload };
}

describe('LLM policy', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('issues prefixed keys whose SHA-256 hash matches hashKey', () => {
    const first = issueKey();
    const second = issueKey();
    expect(first.secret).toMatch(/^smllm_[A-Za-z0-9_-]+$/);
    expect(first.prefix).toBe(first.secret.slice(0, 14));
    expect(first.hash).toBe(hashKey(first.secret));
    expect(first.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.secret).not.toBe(second.secret);
  });

  it('authorizes valid keys with exact scope, endpoint, expiry, and IPv4 allowlist rules', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
    const { ep, key } = makeFixture({}, { ips: ['10.20.0.0/16', '192.168.1.5'] });

    expect(() => authorize(key, ep, 'chat', '10.20.30.40')).not.toThrow();
    expect(() =>
      authorize({ ...key, scope: 'embeddings' }, ep, 'embeddings', '192.168.1.5')
    ).not.toThrow();
    expect(() =>
      authorize({ ...key, expires: '2026-06-01T12:00:01Z' }, ep, 'models', '10.20.0.1')
    ).not.toThrow();
  });

  it('rejects null, expired, revoked, wrong-scope, wrong-endpoint, and disallowed IPs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
    const { ep, key } = makeFixture({}, { ips: ['10.0.0.0/8'] });

    expect(() => authorize(null, ep, 'chat', '10.0.0.1')).toThrow(Fault);
    expect(() => authorize({ ...key, revoked: Date.now() }, ep, 'chat', '10.0.0.1')).toThrow(
      'Invalid or expired API key'
    );
    expect(() =>
      authorize({ ...key, expires: '2026-06-01T12:00:00Z' }, ep, 'chat', '10.0.0.1')
    ).toThrow('Invalid or expired API key');
    expect(() => authorize({ ...key, endpointId: randomUUID() }, ep, 'chat', '10.0.0.1')).toThrow(
      'Key does not grant this operation'
    );
    expect(() => authorize({ ...key, scope: 'models' }, ep, 'chat', '10.0.0.1')).toThrow(
      'Key does not grant this operation'
    );
    expect(() => authorize(key, ep, 'chat', '127.0.0.1')).toThrow('IP denied');
    expect(() => authorize(key, ep, 'chat', '::1')).toThrow('IP denied');
  });

  it('rejects unavailable, remote, disabled, and capability-mismatched models', () => {
    const { inst, ep } = makeFixture();
    const chatBody = { model: ep.alias, messages: [{ role: 'user', content: 'hi' }] };

    expect(() => prepare({ ...inst, models: [] }, ep, chatBody, false)).toThrow(
      expect.objectContaining({ status: 503 })
    );
    expect(() =>
      prepare({ ...inst, models: [makeModel({ remote: true })] }, ep, chatBody, false)
    ).toThrow(expect.objectContaining({ status: 503 }));
    expect(() => prepare(inst, { ...ep, enabled: false }, chatBody, false)).toThrow(
      expect.objectContaining({ status: 503 })
    );
    expect(() => prepare(inst, ep, { model: ep.alias, input: 'hello' }, true)).toThrow(
      expect.objectContaining({ status: 422 })
    );
    expect(() =>
      prepare(
        { ...inst, models: [makeModel({ capabilities: ['embedding'] })] },
        ep,
        chatBody,
        false
      )
    ).toThrow(expect.objectContaining({ status: 422 }));
  });

  it('prepares embedding requests with clamped context and base64 flag', () => {
    const { inst, ep } = makeFixture(
      { capabilities: ['embedding'], context: 2048 },
      { context: 4096, keep: 12 },
      { context: 8192 }
    );

    const prepared = prepare(
      inst,
      ep,
      { model: ep.alias, input: ['one', 'two'], encoding_format: 'base64' },
      true
    );

    expect(prepared).toEqual({
      payload: {
        model: 'llama3:8b',
        keep_alive: '12m',
        input: ['one', 'two'],
        options: { num_ctx: 2048 },
      },
      stream: false,
      base64: true,
    });
  });

  it('rejects embedding requests with a mismatched model alias', () => {
    const { inst, ep } = makeFixture({ capabilities: ['embedding'] });
    expect(() => prepare(inst, ep, { model: 'llama3:8b', input: 'hello' }, true)).toThrow(
      expect.objectContaining({ status: 403, message: 'Model alias denied' })
    );
  });

  it('applies allowed overrides and prefers options fields over top-level fields', () => {
    const { inst, ep } = makeFixture(
      { context: 16384 },
      {
        overrides: ['temperature', 'output', 'context'],
        context: 4096,
        output: 1024,
        temperature: 0.7,
      },
      { context: 8192, output: 512 }
    );

    const prepared = prepare(
      inst,
      ep,
      {
        model: ep.alias,
        stream: true,
        temperature: 1.5,
        max_tokens: 200,
        max_completion_tokens: 300,
        num_ctx: 2048,
        options: { temperature: 0.2, num_predict: 128, num_ctx: 1024 },
        messages: [{ role: 'user', content: 'hello' }],
      },
      false
    );

    expect(prepared.stream).toBe(true);
    expect(prepared.payload.options).toEqual({
      num_ctx: 1024,
      num_predict: 128,
      temperature: 0.2,
    });
  });

  it('rejects disallowed overrides and values exceeding configured instance or endpoint limits', () => {
    const { inst, ep } = makeFixture(
      { context: 8192 },
      { overrides: ['output'], context: 2048, output: 1024 },
      { context: 4096, output: 512 }
    );
    const base = { model: ep.alias, messages: [{ role: 'user', content: 'hi' }] };

    expect(() => prepare(inst, ep, { ...base, temperature: 0.1 }, false)).toThrow(
      'Client override disabled'
    );
    expect(() => prepare(inst, ep, { ...base, num_ctx: 1024 }, false)).toThrow(
      'Client override disabled'
    );
    expect(() => prepare(inst, ep, { ...base, max_completion_tokens: 513 }, false)).toThrow(
      'Request exceeds configured limits'
    );
    expect(() =>
      prepare(inst, { ...ep, overrides: ['context'] }, { ...base, num_ctx: 2049 }, false)
    ).toThrow('Request exceeds configured limits');
  });

  it('rejects tool usage when the model lacks the tools capability', () => {
    const { inst, ep } = makeFixture({ capabilities: ['completion'] });
    expect(() =>
      prepare(
        inst,
        ep,
        {
          model: ep.alias,
          messages: [{ role: 'user', content: 'weather?' }],
          tools: [
            {
              type: 'function',
              function: { name: 'get_weather', parameters: { type: 'object' } },
            },
          ],
        },
        false
      )
    ).toThrow(expect.objectContaining({ status: 422, message: 'Tools unavailable' }));
  });

  it('parses tool call JSON arguments and resolves tool_name from tool_call_id', () => {
    const { inst, ep } = makeFixture({ capabilities: ['completion', 'tools'] });

    const prepared = prepareChat(inst, ep, {
      model: ep.alias,
      messages: [
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_1',
              function: { name: 'get_weather', arguments: '{"city":"Paris"}' },
            },
          ],
        },
        {
          role: 'tool',
          tool_call_id: 'call_1',
          content: '22C',
        },
      ],
    });

    expect(prepared.payload.messages).toEqual([
      {
        role: 'assistant',
        content: '',
        images: undefined,
        tool_name: undefined,
        tool_calls: [{ function: { name: 'get_weather', arguments: { city: 'Paris' } } }],
      },
      {
        role: 'tool',
        content: '22C',
        images: undefined,
        tool_name: 'get_weather',
        tool_calls: undefined,
      },
    ]);
  });

  it('extracts data URL images and joins text parts when vision is supported', () => {
    const { inst, ep } = makeFixture({ capabilities: ['completion', 'vision'] });
    const img = Buffer.from('pngbytes').toString('base64');

    const prepared = prepareChat(inst, ep, {
      model: ep.alias,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'First line' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${img}` } },
            { type: 'text', text: 'Second line' },
          ],
        },
      ],
    });

    expect(prepared.payload.messages).toEqual([
      {
        role: 'user',
        content: 'First line\n\nSecond line',
        images: [img],
        tool_name: undefined,
        tool_calls: undefined,
      },
    ]);
  });

  it('rejects oversized images and more than 3 combined images per message', () => {
    const { inst, ep } = makeFixture({ capabilities: ['completion', 'vision'] });
    const oversized = Buffer.alloc(2097153, 1).toString('base64');
    const tiny = Buffer.from('x').toString('base64');

    expect(() =>
      prepare(
        inst,
        ep,
        { model: ep.alias, messages: [{ role: 'user', content: '', images: [oversized] }] },
        false
      )
    ).toThrow(expect.objectContaining({ status: 413, message: 'Image exceeds 2 MiB' }));

    expect(() =>
      prepare(
        inst,
        ep,
        {
          model: ep.alias,
          messages: [
            {
              role: 'user',
              images: [tiny, tiny],
              content: [
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${tiny}` } },
                { type: 'image_url', image_url: { url: `data:image/webp;base64,${tiny}` } },
              ],
            },
          ],
        },
        false
      )
    ).toThrow(expect.objectContaining({ status: 413, message: 'Too many images' }));
  });

  it('maps response_format variants and lets native format take precedence', () => {
    const { inst, ep } = makeFixture();
    const base = { model: ep.alias, messages: [{ role: 'user', content: 'hi' }] };
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } } };

    expect(
      prepareChat(inst, ep, { ...base, response_format: { type: 'json_object' } }).payload.format
    ).toBe('json');
    expect(
      prepareChat(inst, ep, {
        ...base,
        response_format: { type: 'json_schema', json_schema: { schema } },
      }).payload.format
    ).toEqual(schema);
    expect(
      prepareChat(inst, ep, { ...base, response_format: { type: 'text' } }).payload.format
    ).toBeUndefined();
    expect(
      prepareChat(inst, ep, {
        ...base,
        format: 'json',
        response_format: { type: 'json_schema', json_schema: { schema } },
      }).payload.format
    ).toBe('json');
  });

  it('rejects unknown fields in strict chat and embedding payloads', () => {
    const { inst, ep } = makeFixture({ capabilities: ['completion', 'embedding'] });

    expect(() =>
      prepare(
        inst,
        ep,
        { model: ep.alias, messages: [{ role: 'user', content: 'hi' }], extra: true },
        false
      )
    ).toThrow();
    expect(() => prepare(inst, ep, { model: ep.alias, input: 'hi', extra: true }, true)).toThrow();
  });
});
