import { z } from 'zod';

const name = z.string().trim().min(1).max(80);
const int = (min: number, max: number) => z.number().int().min(min).max(max);
export const tag = z
  .string()
  .max(160)
  .regex(
    /^(?:[a-zA-Z0-9][a-zA-Z0-9_-]*\/)?[a-zA-Z0-9][a-zA-Z0-9._-]*(?::[a-zA-Z0-9][a-zA-Z0-9._-]*)?$/
  )
  .refine((v) => !v.includes('..') && !/[-:]cloud$/i.test(v), 'Use a local model name');
export const target = z.object({
  serverId: z.union([z.literal('hub'), z.string().regex(/^[a-f0-9]{24}$/)]),
  port: int(1024, 65535),
});
export const limits = z.object({
  context: int(512, 131072).default(4096),
  output: int(1, 32768).default(1024),
  temperature: z.number().min(0).max(2).default(0.7),
  keep: int(0, 1440).default(5),
  timeout: int(5, 1800).default(180),
  concurrency: int(1, 16).default(1),
  queue: int(0, 100).default(8),
});
export const instance = target.extend({
  name,
  enabled: z.boolean().default(true),
  maintenance: z.boolean().default(false),
  maxLoaded: int(1, 16).default(1),
  ramReserve: int(0, 65536).default(768),
  diskReserve: int(0, 1048576).default(1024),
  ...limits.shape,
});
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
export const endpoint = limits.extend({
  name,
  slug,
  description: z.string().max(500).default(''),
  owner: name,
  enabled: z.boolean().default(true),
  instanceId: z.uuid(),
  model: tag,
  alias: slug,
  protocol: z.enum(['openai', 'native']).default('openai'),
  rpm: int(1, 10000).default(30),
  daily: int(1, 10000000).default(1000),
  ips: z
    .array(z.union([z.ipv4(), z.cidrv4()]))
    .max(40)
    .default([]),
  overrides: z
    .array(z.enum(['temperature', 'output', 'context']))
    .default(['temperature', 'output']),
});
export const keyInput = z.object({
  name,
  scope: z.enum(['all', 'chat', 'embeddings', 'models']),
  expires: z.iso.datetime().optional(),
});
export const suites = {
  Coding: 'Write a TypeScript function that merges overlapping intervals. Explain complexity.',
  Reasoning:
    'If three machines make three parts in three minutes, how long do six machines need to make twelve parts? Explain.',
  Summarization:
    'Summarize in one sentence: A maintenance window began at 02:00 UTC. A migration failed at 02:15. The database was restored by 02:22 without data loss.',
  Linux:
    'A Linux service is active but its port is unreachable. Outline a safe, read-only diagnostic sequence.',
  JSON: 'Return only a JSON object with exactly two keys, status set to ok and count set to the number 3.',
  Everyday: 'Write a concise invitation to a team lunch on Friday at noon.',
};
export const benchmark = z.object({
  suite: z.enum([...Object.keys(suites), 'Custom']),
  prompt: z.string().trim().min(1).max(4000),
  repetitions: int(1, 10),
  mode: z.enum(['cold', 'warm']),
  context: limits.shape.context,
  output: limits.shape.output,
});
export const serviceOps = [
  'install',
  'upgrade',
  'start',
  'stop',
  'restart',
  'configure',
  'rollback',
] as const;
export const jobInput = z.object({
  instanceId: z.uuid(),
  op: z.enum(['pull', 'copy', 'create', 'load', 'unload', 'delete', 'benchmark', ...serviceOps]),
  model: tag.optional(),
  destination: tag.optional(),
  system: z.string().max(4000).optional(),
  temperature: limits.shape.temperature,
  benchmark: benchmark.optional(),
  confirmed: z.boolean().optional(),
});
export type Target = z.infer<typeof target>;
export type Config = z.infer<typeof instance>;
export type Endpoint = z.infer<typeof endpoint> & { _id: string; created: number };
export type Key = z.infer<typeof keyInput> & {
  _id: string;
  prefix: string;
  endpointId: string;
  created: number;
  revoked?: number;
  used?: number;
};
export type JobInput = z.infer<typeof jobInput>;
export type Hardware = {
  ram: number | null;
  available: number | null;
  disk: number | null;
  cpu: number | null;
  gpu: number | null;
  vram: number | null;
  used: number | null;
  temp: number | null;
  power: number | null;
  device: string | null;
  service: string;
  managed: boolean;
  installable: boolean;
  config: string;
  release: string;
};
export type Inventory = {
  name: string;
  digest: string;
  size: number;
  modified: string;
  family?: string;
  parameters?: string;
  quant?: string;
  capabilities: string[];
  context?: number;
  loaded: boolean;
  expires?: string;
  vram?: number;
  allocated?: number;
  configured?: number;
  remote?: boolean;
};
export type Instance = Config & {
  _id: string;
  provider: 'ollama';
  version?: string;
  seen?: number;
  checked?: number;
  error?: string;
  models: Inventory[];
  hardware?: Hardware;
  alerts?: string[];
};
export type Stats = {
  prompt?: number;
  tokens?: number;
  speed?: number;
  promptSpeed?: number;
  load?: number;
  ttft?: number;
  duration?: number;
  wait?: number;
};
export type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  thinking?: string;
  tools?: unknown[];
  metrics?: Stats;
  partial?: boolean;
};
export type ChatSnapshot = {
  started?: number;
  run: string | null;
  running: boolean;
  history?: ChatMessage[];
  answer?: ChatMessage;
  error: string;
};
export type Result = Stats & {
  at: number;
  error?: string;
  valid?: boolean;
  answer?: string;
  ram?: number;
  vram?: number;
};
export type Job = JobInput & {
  _id: string;
  created: number;
  actor: string;
  started?: number;
  finished?: number;
  state: 'queued' | 'running' | 'cancelling' | 'cancelled' | 'interrupted' | 'failed' | 'succeeded';
  log?: { at: number; progress: string }[];
  progress?: string;
  layers?: { digest: string; total: number; completed: number }[];
  error?: string;
  results?: Result[];
  hardware?: Hardware;
  version?: string;
  digest?: string;
  quant?: string;
  revision?: string;
  score?: number;
};
export type Event = Stats & {
  _id: string;
  at: number;
  instanceId?: string;
  model?: string;
  endpointId?: string;
  action: string;
  actor: string;
  status: number;
  error?: string;
  hardware?: Hardware;
  detail?: string;
};
export type Access = 'viewer' | 'inference' | 'operator' | 'admin';
export type Suite = {
  _id: string;
  name: string;
  version: number;
  actor: string;
  created: number;
  config: z.infer<typeof benchmark>;
};
export type Dashboard = {
  userId: string;
  presets: Suite[];
  role: Access;
  user: string;
  servers: { id: string; name: string }[];
  instances: Instance[];
  endpoints: Endpoint[];
  keys: Key[];
  jobs: Job[];
  events: Event[];
  samples: Event[];
  publicUrl: string;
  retention: number;
  active: Record<string, number>;
  now: number;
};
export const MiB = 1048576;
export function compatibility(m: Inventory, i: Instance) {
  const estimate = m.size * 1.1 + i.context * 131072;
  const h = i.hardware;
  const gpu = h?.vram != null && h.used != null ? h.vram - h.used : null;
  const fit =
    gpu != null && estimate <= gpu
      ? 'Likely GPU fit'
      : h?.available == null
        ? 'Memory unknown'
        : estimate < h.available - i.ramReserve * MiB
          ? 'CPU offload possible'
          : 'Memory pressure possible';
  return {
    estimate,
    fit,
    disk:
      h?.disk != null && m.size > h.disk - i.diskReserve * MiB ? 'Low space for another copy' : '',
  };
}
export function serviceConfig(c: Config) {
  return (
    [
      '[Service]',
      ...Object.entries({
        OLLAMA_NUM_PARALLEL: c.concurrency,
        OLLAMA_MAX_LOADED_MODELS: c.maxLoaded,
        OLLAMA_CONTEXT_LENGTH: c.context,
        OLLAMA_KEEP_ALIVE: c.keep + 'm',
      }).map(([key, value]) => 'Environment="' + key + '=' + value + '"'),
    ].join('\n') + '\n'
  );
}
export function percentile(numbers: (number | undefined)[], p: number) {
  const values = numbers.filter((x): x is number => x != null).sort((a, b) => a - b);
  return values[Math.ceil(values.length * p) - 1];
}
