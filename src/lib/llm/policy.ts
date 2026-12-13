import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ipMatches } from '@/lib/fleet/access';
import { type Instance, type Endpoint, type Key } from './contract';
import { Fault } from './errors';

export function hashKey(secret: string) {
  return createHash('sha256').update(secret).digest('hex');
}
export function issueKey() {
  const secret = 'smllm_' + randomBytes(32).toString('base64url');
  return { secret, hash: hashKey(secret), prefix: secret.slice(0, 14) };
}
export function authorize(key: Key | null, e: Endpoint, scope: string, ip: string) {
  if (!key || key.revoked || (key.expires && Date.parse(key.expires) <= Date.now()))
    throw new Fault('Invalid or expired API key', 401);
  if (key.endpointId !== e._id || (key.scope !== 'all' && key.scope !== scope))
    throw new Fault('Key does not grant this operation', 403);
  if (
    e.ips.length &&
    (!z.ipv4().safeParse(ip).success || !e.ips.some((rule) => ipMatches(ip, rule)))
  )
    throw new Fault('IP denied', 403);
}
const image = z
  .string()
  .max(2800000)
  .regex(/^[a-zA-Z0-9+/]+={0,2}$/);
const part = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({
    type: z.literal('image_url'),
    image_url: z.object({ url: z.string().regex(/^data:image\/(?:png|jpeg|webp);base64,/) }),
  }),
]);
const jsonObject = z.record(z.string(), z.unknown());
const fnName = z.string().regex(/^[\w-]{1,128}$/);
const message = z.object({
  role: z.enum(['system', 'user', 'assistant', 'tool']),
  content: z.union([z.string(), z.array(part).max(10), z.null()]),
  images: z.array(image).max(3).optional(),
  tool_call_id: z.string().optional(),
  tool_name: fnName.optional(),
  tool_calls: z
    .array(
      z.object({
        id: z.string().optional(),
        function: z.object({ name: fnName, arguments: z.union([z.string(), jsonObject]) }),
      })
    )
    .max(32)
    .optional(),
});
const common = { model: z.string().max(160), stream: z.boolean().default(false) };
const temperature = z.number().min(0).max(2).optional();
const size = z.number().int().positive().optional();
const options = z.strictObject({ temperature, num_ctx: size, num_predict: size });
const chat = z.strictObject({
  ...common,
  messages: z.array(message).min(1).max(256),
  temperature,
  max_tokens: size,
  max_completion_tokens: size,
  num_ctx: size,
  options: options.optional(),
  tools: z
    .array(
      z.object({
        type: z.literal('function'),
        function: z.object({
          name: fnName,
          description: z.string().optional(),
          parameters: jsonObject,
        }),
      })
    )
    .max(64)
    .optional(),
  response_format: z
    .discriminatedUnion('type', [
      z.object({ type: z.literal('json_object') }),
      z.object({ type: z.literal('json_schema'), json_schema: z.object({ schema: jsonObject }) }),
      z.object({ type: z.literal('text') }),
    ])
    .optional(),
  stream_options: z.object({ include_usage: z.boolean() }).optional(),
  format: z.union([z.literal('json'), jsonObject]).optional(),
  tool_choice: z.literal('auto').optional(),
  n: z.literal(1).optional(),
  user: z.string().optional(),
});
const embed = z.strictObject({
  model: common.model,
  input: z.union([z.string().min(1), z.array(z.string().min(1)).min(1).max(64)]),
  encoding_format: z.enum(['float', 'base64']).optional(),
  user: z.string().optional(),
});
export function prepare(i: Instance, e: Endpoint, body: unknown, embedding: boolean) {
  const m = i.models.find((m) => m.name === e.model);
  if (!m || m.remote) throw new Fault('Local model unavailable', 503);
  if (!e.enabled) throw new Fault('Endpoint disabled', 503);
  if (!m.capabilities.includes(embedding ? 'embedding' : 'completion'))
    throw new Fault('Model does not advertise this capability', 422);
  const base = { model: e.model, keep_alive: e.keep + 'm' };
  const context = Math.min(i.context, e.context, m.context || Infinity);
  if (embedding) {
    const d = embed.parse(body);
    if (d.model !== e.alias) throw new Fault('Model alias denied', 403);
    return {
      payload: { ...base, input: d.input, options: { num_ctx: context } },
      stream: false,
      base64: d.encoding_format === 'base64',
    };
  }
  const d = chat.parse(body);
  if (d.model !== e.alias) throw new Fault('Model alias denied', 403);
  const output = d.options?.num_predict ?? d.max_tokens ?? d.max_completion_tokens;
  const ctx = d.options?.num_ctx ?? d.num_ctx;
  const temp = d.options?.temperature ?? d.temperature;
  if (
    (output != null && !e.overrides.includes('output')) ||
    (ctx != null && !e.overrides.includes('context')) ||
    (temp != null && !e.overrides.includes('temperature'))
  )
    throw new Fault('Client override disabled', 403);
  if ((output && output > Math.min(e.output, i.output)) || (ctx && ctx > context))
    throw new Fault('Request exceeds configured limits');
  const tools = d.tools?.length || d.messages.some((x) => x.tool_calls || x.role === 'tool');
  if (tools && !m.capabilities.includes('tools')) throw new Fault('Tools unavailable', 422);
  const messages = d.messages.map((x) => {
    const parts = Array.isArray(x.content) ? x.content : [];
    const images = [
      ...(x.images ?? []),
      ...parts.flatMap((p) =>
        p.type === 'image_url' ? [image.parse(p.image_url.url.split(',')[1])] : []
      ),
    ];
    if (images.length && !m.capabilities.includes('vision'))
      throw new Fault('Images unavailable', 422);
    if (images.some((s) => Buffer.byteLength(s, 'base64') > 2097152))
      throw new Fault('Image exceeds 2 MiB', 413);
    if (images.length > 3) throw new Fault('Too many images', 413);
    return {
      role: x.role,
      content:
        typeof x.content === 'string'
          ? x.content
          : parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n'),
      images: images.length ? images : undefined,
      tool_name:
        x.tool_name ??
        (x.tool_call_id
          ? d.messages.flatMap((v) => v.tool_calls ?? []).find((t) => t.id === x.tool_call_id)
              ?.function.name
          : undefined),
      tool_calls: x.tool_calls?.map((t) => ({
        function: {
          name: t.function.name,
          arguments:
            typeof t.function.arguments === 'string'
              ? jsonObject.parse(JSON.parse(t.function.arguments))
              : t.function.arguments,
        },
      })),
    };
  });
  const format =
    d.format ??
    (d.response_format?.type === 'json_object'
      ? 'json'
      : d.response_format?.type === 'json_schema'
        ? d.response_format.json_schema.schema
        : undefined);
  return {
    payload: {
      ...base,
      messages,
      tools: d.tools,
      format,
      stream: true,
      options: {
        num_ctx: ctx ?? context,
        num_predict: output ?? Math.min(e.output, i.output),
        temperature: temp ?? e.temperature,
      },
    },
    stream: d.stream,
  };
}
