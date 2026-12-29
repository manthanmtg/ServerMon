/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import {
  MiB,
  benchmark,
  compatibility,
  endpoint,
  instance,
  jobInput,
  keyInput,
  percentile,
  serviceConfig,
  tag,
  target,
  type Hardware,
  type Instance,
  type Inventory,
} from './contract';

function makeHardware(overrides: Partial<Hardware> = {}): Hardware {
  return {
    ram: 16384 * MiB,
    available: 8192 * MiB,
    disk: 20480 * MiB,
    cpu: 20,
    gpu: null,
    vram: null,
    used: null,
    temp: null,
    power: null,
    device: null,
    service: 'active',
    managed: true,
    installable: true,
    config: '',
    release: '0.6.0',
    ...overrides,
  };
}

function makeInstance(overrides: Partial<Instance> = {}): Instance {
  return {
    _id: 'inst-1',
    provider: 'ollama',
    serverId: 'hub',
    port: 11434,
    name: 'Local Ollama',
    enabled: true,
    maintenance: false,
    maxLoaded: 1,
    ramReserve: 768,
    diskReserve: 1024,
    context: 4096,
    output: 1024,
    temperature: 0.7,
    keep: 5,
    timeout: 180,
    concurrency: 1,
    queue: 8,
    models: [],
    hardware: makeHardware(),
    ...overrides,
  };
}

function makeModel(overrides: Partial<Inventory> = {}): Inventory {
  return {
    name: 'qwen3:8b',
    digest: 'sha256:abc123',
    size: 4096 * MiB,
    modified: '2026-12-01T00:00:00Z',
    capabilities: ['chat'],
    loaded: false,
    ...overrides,
  };
}

describe('LLM contract schemas', () => {
  describe('tag', () => {
    it('accepts local model names with optional namespace and tag', () => {
      expect(tag.parse('llama3.2')).toBe('llama3.2');
      expect(tag.parse('qwen3:8b')).toBe('qwen3:8b');
      expect(tag.parse('my-org/custom_model:q4_K_M')).toBe('my-org/custom_model:q4_K_M');
    });

    it('rejects path traversal and remote cloud suffixes', () => {
      expect(tag.safeParse('org/model..v2').success).toBe(false);
      expect(tag.safeParse('qwen3:cloud').success).toBe(false);
      expect(tag.safeParse('qwen3-CLOUD').success).toBe(false);
    });

    it('rejects invalid characters, leading punctuation, and oversized names', () => {
      expect(tag.safeParse('-model').success).toBe(false);
      expect(tag.safeParse('model with spaces').success).toBe(false);
      expect(tag.safeParse('a/b/c').success).toBe(false);
      expect(tag.safeParse('a'.repeat(161)).success).toBe(false);
    });
  });

  describe('target', () => {
    it('accepts hub or a 24-char lowercase hex server id with a valid port', () => {
      expect(target.parse({ serverId: 'hub', port: 11434 })).toEqual({
        serverId: 'hub',
        port: 11434,
      });
      expect(target.parse({ serverId: 'a'.repeat(24), port: 1024 }).serverId).toBe('a'.repeat(24));
    });

    it('rejects invalid server ids and ports outside the unprivileged range', () => {
      expect(target.safeParse({ serverId: 'node-1', port: 11434 }).success).toBe(false);
      expect(target.safeParse({ serverId: 'A'.repeat(24), port: 11434 }).success).toBe(false);
      expect(target.safeParse({ serverId: 'hub', port: 1023 }).success).toBe(false);
      expect(target.safeParse({ serverId: 'hub', port: 65536 }).success).toBe(false);
      expect(target.safeParse({ serverId: 'hub', port: 11434.5 }).success).toBe(false);
    });
  });

  describe('instance', () => {
    it('applies documented defaults and trims the name', () => {
      const parsed = instance.parse({
        serverId: 'hub',
        port: 11434,
        name: '  Primary  ',
      });

      expect(parsed.name).toBe('Primary');
      expect(parsed.enabled).toBe(true);
      expect(parsed.maintenance).toBe(false);
      expect(parsed.maxLoaded).toBe(1);
      expect(parsed.ramReserve).toBe(768);
      expect(parsed.diskReserve).toBe(1024);
      expect(parsed.context).toBe(4096);
      expect(parsed.output).toBe(1024);
      expect(parsed.temperature).toBe(0.7);
      expect(parsed.keep).toBe(5);
      expect(parsed.timeout).toBe(180);
      expect(parsed.concurrency).toBe(1);
      expect(parsed.queue).toBe(8);
    });

    it('rejects out-of-range limits', () => {
      expect(instance.safeParse({ serverId: 'hub', port: 11434, name: '' }).success).toBe(false);
      expect(
        instance.safeParse({ serverId: 'hub', port: 11434, name: 'x', context: 256 }).success
      ).toBe(false);
      expect(
        instance.safeParse({ serverId: 'hub', port: 11434, name: 'x', temperature: 2.1 }).success
      ).toBe(false);
    });
  });

  describe('endpoint', () => {
    const validUuid = '11111111-1111-4111-8111-111111111111';

    it('accepts valid IPv4 addresses and CIDRs and fills defaults', () => {
      const parsed = endpoint.parse({
        name: 'Chat API',
        slug: 'chat-api',
        owner: 'Platform',
        instanceId: validUuid,
        model: 'qwen3:8b',
        alias: 'qwen3',
        ips: ['192.0.2.10', '10.0.0.0/24'],
      });

      expect(parsed.protocol).toBe('openai');
      expect(parsed.enabled).toBe(true);
      expect(parsed.description).toBe('');
      expect(parsed.rpm).toBe(30);
      expect(parsed.daily).toBe(1000);
      expect(parsed.overrides).toEqual(['temperature', 'output']);
    });

    it('rejects invalid slugs, instance ids, and IP entries', () => {
      const base = {
        name: 'Chat API',
        slug: 'chat-api',
        owner: 'Platform',
        instanceId: validUuid,
        model: 'qwen3:8b',
        alias: 'qwen3',
      };
      expect(endpoint.safeParse({ ...base, slug: 'Chat_API' }).success).toBe(false);
      expect(endpoint.safeParse({ ...base, instanceId: 'not-a-uuid' }).success).toBe(false);
      expect(endpoint.safeParse({ ...base, ips: ['not-an-ip'] }).success).toBe(false);
      expect(endpoint.safeParse({ ...base, overrides: ['model'] }).success).toBe(false);
    });
  });

  describe('keyInput, benchmark, and jobInput', () => {
    it('validates keyInput scopes and optional ISO expiry', () => {
      expect(keyInput.parse({ name: 'CI', scope: 'chat' })).toEqual({ name: 'CI', scope: 'chat' });
      expect(
        keyInput.safeParse({
          name: 'CI',
          scope: 'all',
          expires: '2027-01-01T00:00:00Z',
        }).success
      ).toBe(true);
      expect(keyInput.safeParse({ name: 'CI', scope: 'admin' }).success).toBe(false);
      expect(keyInput.safeParse({ name: 'CI', scope: 'all', expires: 'tomorrow' }).success).toBe(
        false
      );
    });

    it('accepts built-in suites and Custom prompts in benchmark', () => {
      expect(
        benchmark.safeParse({
          suite: 'Coding',
          prompt: 'Sort a list.',
          repetitions: 3,
          mode: 'warm',
          context: 4096,
          output: 512,
        }).success
      ).toBe(true);
      expect(
        benchmark.safeParse({
          suite: 'Custom',
          prompt: '   ',
          repetitions: 1,
          mode: 'cold',
          context: 4096,
          output: 512,
        }).success
      ).toBe(false);
      expect(
        benchmark.safeParse({
          suite: 'Unknown',
          prompt: 'Hi',
          repetitions: 1,
          mode: 'cold',
          context: 4096,
          output: 512,
        }).success
      ).toBe(false);
    });

    it('validates jobInput operations and optional model tags', () => {
      const id = '11111111-1111-4111-8111-111111111111';
      expect(jobInput.safeParse({ instanceId: id, op: 'pull', model: 'qwen3:8b' }).success).toBe(
        true
      );
      expect(jobInput.safeParse({ instanceId: id, op: 'upgrade', confirmed: true }).success).toBe(
        true
      );
      expect(jobInput.safeParse({ instanceId: id, op: 'format' }).success).toBe(false);
    });
  });
});

describe('compatibility', () => {
  it('reports Likely GPU fit when the estimate fits inside free VRAM', () => {
    const model = makeModel({ size: 2048 * MiB });
    const inst = makeInstance({
      context: 4096,
      hardware: makeHardware({ vram: 8192 * MiB, used: 1024 * MiB, disk: 20480 * MiB }),
    });

    const result = compatibility(model, inst);
    expect(result.estimate).toBeCloseTo(2048 * MiB * 1.1 + 4096 * 131072);
    expect(result.fit).toBe('Likely GPU fit');
    expect(result.disk).toBe('');
  });

  it('reports CPU offload possible when VRAM is insufficient but free RAM covers reserves', () => {
    const model = makeModel({ size: 4096 * MiB });
    const inst = makeInstance({
      ramReserve: 512,
      hardware: makeHardware({ vram: 4096 * MiB, used: 2048 * MiB, available: 8192 * MiB }),
    });

    expect(compatibility(model, inst).fit).toBe('CPU offload possible');
  });

  it('reports Memory pressure possible when free RAM after reserve is below the estimate', () => {
    const model = makeModel({ size: 4096 * MiB });
    const inst = makeInstance({
      ramReserve: 1024,
      hardware: makeHardware({ vram: null, used: null, available: 5120 * MiB }),
    });

    expect(compatibility(model, inst).fit).toBe('Memory pressure possible');
  });

  it('reports Memory unknown when hardware memory metrics are unavailable', () => {
    const result = compatibility(makeModel(), makeInstance({ hardware: undefined }));
    expect(result.fit).toBe('Memory unknown');
    expect(result.disk).toBe('');
  });

  it('warns when free disk minus reserve is smaller than the model size', () => {
    const model = makeModel({ size: 4096 * MiB });
    const inst = makeInstance({
      diskReserve: 1024,
      hardware: makeHardware({ disk: 5000 * MiB }),
    });

    expect(compatibility(model, inst).disk).toBe('Low space for another copy');
  });
});

describe('serviceConfig', () => {
  it('renders a systemd Service drop-in with configured environment variables', () => {
    const inst = makeInstance({
      concurrency: 3,
      maxLoaded: 2,
      context: 8192,
      keep: 15,
    });

    expect(serviceConfig(inst)).toBe(
      [
        '[Service]',
        'Environment="OLLAMA_NUM_PARALLEL=3"',
        'Environment="OLLAMA_MAX_LOADED_MODELS=2"',
        'Environment="OLLAMA_CONTEXT_LENGTH=8192"',
        'Environment="OLLAMA_KEEP_ALIVE=15m"',
      ].join('\n') + '\n'
    );
  });
});

describe('percentile', () => {
  it('returns undefined for empty or all-undefined inputs', () => {
    expect(percentile([], 0.5)).toBeUndefined();
    expect(percentile([undefined, undefined], 0.95)).toBeUndefined();
  });

  it('filters undefined values and sorts numerically', () => {
    const samples = [100, undefined, 2, 10, 20, undefined];
    expect(percentile(samples, 0.5)).toBe(10);
    expect(percentile(samples, 0.95)).toBe(100);
    expect(percentile(samples, 1)).toBe(100);
  });
});
