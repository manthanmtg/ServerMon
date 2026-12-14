import { randomUUID } from 'node:crypto';
import NodeModel from '@/models/Node';
import { resolveAgentEndpoint } from '@/lib/fleet/resolveAgentEndpoint';
import { local, signedRequest, type Operation } from './bridge';
import { type Hardware, type Target, type Inventory, type Stats, tag } from './contract';
import { Fault } from './errors';

export interface InferenceProvider {
  health(): Promise<string>;
  inventory(previous?: Inventory[]): Promise<Inventory[]>;
  metadata(name: string): Promise<Partial<Inventory>>;
  resources(): Promise<Hardware>;
  infer(
    action: 'chat' | 'embed',
    payload: Record<string, unknown>,
    signal: AbortSignal,
    id: string
  ): Promise<Response>;
  manage?: (
    action: Operation['action'],
    payload: Record<string, unknown>,
    signal: AbortSignal
  ) => Promise<Response>;
}

async function transport(
  target: Target,
  action: Operation['action'],
  payload?: Record<string, unknown>,
  signal = AbortSignal.timeout(10000),
  id: string = randomUUID()
) {
  const op = { port: target.port, action, payload, id };
  if (target.serverId === 'hub') return local(op, signal);
  const node = await NodeModel.findById(target.serverId).select('+ptyBridge.authToken').lean();
  if (
    !node ||
    node.status === 'disabled' ||
    !node.pairingVerifiedAt ||
    node.maintenance?.enabled ||
    !node.frpcConfig?.tlsEnabled
  )
    throw new Fault('Fleet node unavailable, in maintenance or missing FRP TLS', 503);
  const tunnel = await resolveAgentEndpoint(target.serverId, {
    Node: { findById: async () => node },
  });
  if (!tunnel) throw new Fault('Enable the Fleet terminal bridge and update the agent', 503);
  return fetch('http://127.0.0.1:' + tunnel.port + '/llm', {
    ...signedRequest(op, tunnel.authToken),
    signal,
    redirect: 'error',
    cache: 'no-store',
  });
}
export async function checked(res: Response) {
  if (!res.ok) {
    await res.body?.cancel();
    throw new Fault('Provider returned HTTP ' + res.status, res.status >= 400 ? res.status : 502);
  }
  return res;
}
export function provider(target: Target): InferenceProvider {
  async function json(action: Operation['action'], payload?: Record<string, unknown>) {
    return (await checked(await transport(target, action, payload))).json();
  }
  async function metadata(model: string) {
    const d = await json('show', { model });
    const info = d.model_info ?? {};
    const context = info[info['general.architecture'] + '.context_length'];
    return {
      capabilities: (d.capabilities ?? []) as string[],
      context: typeof context === 'number' ? context : undefined,
      remote: Boolean(d.remote_host || d.remote_model),
    };
  }
  return {
    async health() {
      const d = await json('version');
      if (typeof d.version !== 'string') throw new Fault('Invalid Ollama version', 502);
      return d.version;
    },
    metadata,
    resources: () => json('observe'),
    async inventory(previous = []) {
      const [tags, ps] = await Promise.all([json('tags'), json('ps')]);
      const out: Inventory[] = [];
      for (const m of tags.models) {
        const live = ps.models.find((p: { name: string }) => p.name === m.name);
        const old = previous.find(
          (p) => p.digest === m.digest && p.name === m.name && p.capabilities.length
        );
        const details =
          old ?? (tag.safeParse(m.name).success ? await metadata(m.name).catch(() => null) : null);
        out.push({
          name: m.name,
          size: m.size,
          modified: m.modified_at,
          digest: m.digest,
          family: m.details?.family,
          parameters: m.details?.parameter_size,
          quant: m.details?.quantization_level,
          loaded: !!live,
          expires: live?.expires_at,
          vram: live?.size_vram,
          allocated: live?.size,
          configured: live?.context_length,
          context: details?.context,
          capabilities: details?.capabilities ?? [],
          remote: !!(m.remote_host || m.remote_model || details?.remote),
        });
      }
      return out;
    },
    infer: (action, payload, signal, id) => transport(target, action, payload, signal, id),
    manage: (action, payload, signal) => transport(target, action, payload, signal),
  };
}
export type Frame = {
  servermon?: Stats;
  error?: string;
  done?: boolean;
  done_reason?: string;
  status?: string;
  digest?: string;
  total?: number;
  completed?: number;
  message?: {
    content?: string;
    thinking?: string;
    tool_calls?: { function: { name: string; arguments: unknown } }[];
  };
  eval_count?: number;
  prompt_eval_count?: number;
  eval_duration?: number;
  prompt_eval_duration?: number;
  load_duration?: number;
};
export async function* frames(
  response: Response,
  idle = 90000,
  signal?: AbortSignal
): AsyncGenerator<Frame> {
  if (!response.body) throw new Fault('Empty response', 502);
  signal?.throwIfAborted();
  const reader = response.body.getReader();
  let pending = '';
  const decoder = new TextDecoder();
  let aborted = false;
  const onAbort = () => {
    aborted = true;
    void reader.cancel();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    while (true) {
      signal?.throwIfAborted();
      let expired = false;
      const timer = setTimeout(() => {
        expired = true;
        void reader.cancel();
      }, idle);
      const { value, done } = await reader.read().finally(() => clearTimeout(timer));
      if (aborted || signal?.aborted)
        throw signal?.reason ?? new DOMException('Aborted', 'AbortError');
      if (expired) throw new Fault('Provider idle timeout', 504);
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split('\n');
      pending = done ? '' : lines.pop()!;
      if (pending.length > 8 * 1024 * 1024) throw new Fault('Provider frame too large', 502);
      for (const line of lines) {
        if (!line.trim()) continue;
        let frame: Frame;
        try {
          frame = JSON.parse(line);
        } catch {
          throw new Fault('Malformed provider stream', 502);
        }
        if (frame.error)
          throw new Fault(
            'Provider rejected the operation. Check model name, resources and service logs.',
            502
          );
        yield frame;
      }
      if (done) return;
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await reader.cancel().catch(() => {});
  }
}
export function rate(count?: number, ns?: number) {
  return count != null && ns && ns > 0 ? (count * 1e9) / ns : undefined;
}
export function stats(frame: Frame): Stats {
  return {
    prompt: frame.prompt_eval_count,
    tokens: frame.eval_count,
    load: frame.load_duration != null ? frame.load_duration / 1e6 : undefined,
    speed: rate(frame.eval_count, frame.eval_duration),
    promptSpeed: rate(frame.prompt_eval_count, frame.prompt_eval_duration),
  };
}
export function hasOutput(f: Frame) {
  return !!(f.message?.content || f.message?.thinking || f.message?.tool_calls?.length);
}
