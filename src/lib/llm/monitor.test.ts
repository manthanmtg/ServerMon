/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { instance, MiB, type Hardware, type Instance, type Inventory } from './contract';
import { Fault } from './errors';
import { monitor, poll } from './monitor';

const mocks = vi.hoisted(() => ({
  record: vi.fn(async () => {}),
  updateOne: vi.fn(),
  findInstances: vi.fn(),
  findEvents: vi.fn(),
  resources: vi.fn(),
  health: vi.fn(),
  inventory: vi.fn(),
  dispatchAlert: vi.fn(async () => {}),
  AlertChannel: {},
  AlertSubscription: {},
  FleetLogEvent: {},
}));

vi.mock('./store', () => ({
  record: mocks.record,
  store: async () => ({
    instances: {
      updateOne: mocks.updateOne,
      find: mocks.findInstances,
    },
    events: {
      find: mocks.findEvents,
    },
  }),
}));

vi.mock('./provider', () => ({
  provider: () => ({
    resources: mocks.resources,
    health: mocks.health,
    inventory: mocks.inventory,
  }),
}));

vi.mock('@/lib/fleet/alerts', () => ({
  dispatchAlert: mocks.dispatchAlert,
}));

vi.mock('@/models/AlertChannel', () => ({ default: mocks.AlertChannel }));
vi.mock('@/models/AlertSubscription', () => ({ default: mocks.AlertSubscription }));
vi.mock('@/models/FleetLogEvent', () => ({ default: mocks.FleetLogEvent }));

function makeHardware(overrides: Partial<Hardware> = {}): Hardware {
  return {
    ram: 16384 * MiB,
    available: 8192 * MiB,
    disk: 50000 * MiB,
    cpu: 12,
    gpu: 10,
    vram: 8192 * MiB,
    used: 1024 * MiB,
    temp: 58,
    power: 45,
    device: 'RTX 4060',
    service: 'active',
    managed: true,
    installable: false,
    config: 'ok',
    release: '0.6.0',
    ...overrides,
  };
}

function makeModel(overrides: Partial<Inventory> = {}): Inventory {
  return {
    name: 'llama3:8b',
    digest: 'sha256:abc',
    size: 4_500_000_000,
    modified: '2026-12-01T00:00:00.000Z',
    capabilities: ['completion'],
    loaded: true,
    ...overrides,
  };
}

function makeInstance(overrides: Partial<Instance> = {}): Instance {
  return {
    ...instance.parse({
      serverId: 'hub',
      name: 'Primary Ollama',
      port: 11434,
      ramReserve: 768,
      diskReserve: 1024,
    }),
    _id: 'inst-1',
    provider: 'ollama',
    models: [],
    ...overrides,
  };
}

function stubRecentEvents(events: Array<{ status: number; ttft?: number }>) {
  const toArray = vi.fn(async () => events);
  const limit = vi.fn(() => ({ toArray }));
  const sort = vi.fn(() => ({ limit }));
  mocks.findEvents.mockReturnValue({ sort });
  return { sort, limit, toArray };
}

describe('LLM instance monitor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resources.mockResolvedValue(makeHardware());
    mocks.health.mockResolvedValue('0.6.0');
    mocks.inventory.mockResolvedValue([makeModel()]);
    mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
    mocks.dispatchAlert.mockResolvedValue(undefined);
    stubRecentEvents([]);
  });

  it('records a 200 sample with loaded model names on a healthy poll', async () => {
    const inst = makeInstance({
      models: [makeModel({ name: 'old:1b', loaded: false })],
    });
    const nextModels = [
      makeModel({ name: 'llama3:8b', loaded: true }),
      makeModel({ name: 'nomic-embed:latest', loaded: false }),
      makeModel({ name: 'qwen2.5:7b', loaded: true }),
    ];
    mocks.inventory.mockResolvedValue(nextModels);

    await poll(inst);

    expect(mocks.inventory).toHaveBeenCalledWith(inst.models);
    expect(mocks.updateOne).toHaveBeenCalledWith(
      {
        _id: 'inst-1',
        $or: [{ checked: { $lte: expect.any(Number) } }, { checked: { $exists: false } }],
      },
      {
        $set: expect.objectContaining({
          version: '0.6.0',
          models: nextModels,
          error: '',
          alerts: [],
          checked: expect.any(Number),
          seen: expect.any(Number),
        }),
      }
    );
    expect(mocks.record).toHaveBeenCalledWith({
      instanceId: 'inst-1',
      actor: 'monitor',
      action: 'sample',
      hardware: expect.objectContaining({ service: 'active' }),
      status: 200,
      error: '',
      detail: 'llama3:8b, qwen2.5:7b',
    });
    expect(mocks.dispatchAlert).not.toHaveBeenCalled();
  });

  it('marks partial errors when resources or model capabilities are unavailable', async () => {
    mocks.resources.mockRejectedValueOnce(new Error('probe failed'));
    mocks.inventory.mockResolvedValueOnce([makeModel({ capabilities: [] })]);

    await poll(makeInstance());

    expect(mocks.updateOne).toHaveBeenCalledWith(expect.anything(), {
      $set: expect.objectContaining({
        hardware: undefined,
        error: 'Some model capabilities unavailable',
        alerts: [],
      }),
    });
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'sample',
        status: 503,
        error: 'Some model capabilities unavailable',
      })
    );
    expect(mocks.dispatchAlert).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mocks.resources.mockRejectedValueOnce(new Error('probe failed'));
    mocks.inventory.mockResolvedValueOnce([makeModel()]);
    mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
    stubRecentEvents([]);

    await poll(makeInstance());

    expect(mocks.updateOne).toHaveBeenCalledWith(expect.anything(), {
      $set: expect.objectContaining({
        error: 'Resource observations unavailable',
        alerts: [],
      }),
    });
  });

  it('raises Offline when health fails and Inventory unavailable when only inventory fails', async () => {
    mocks.health.mockRejectedValueOnce(new Fault('Connection refused', 503));

    await poll(makeInstance());

    expect(mocks.updateOne).toHaveBeenCalledWith(expect.anything(), {
      $set: expect.objectContaining({
        error: 'Connection refused',
        alerts: ['Offline'],
      }),
    });
    expect(mocks.dispatchAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'LLM · Primary Ollama',
        message: 'Offline',
        eventKind: 'llm.alert',
        nodeId: undefined,
        severity: 'warn',
      }),
      {
        AlertChannel: mocks.AlertChannel,
        AlertSubscription: mocks.AlertSubscription,
        FleetLogEvent: mocks.FleetLogEvent,
      }
    );

    vi.clearAllMocks();
    mocks.health.mockResolvedValueOnce('0.6.0');
    mocks.inventory.mockRejectedValueOnce(new Fault('Inventory timed out', 504));
    mocks.resources.mockResolvedValueOnce(makeHardware());
    mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
    stubRecentEvents([]);

    await poll(makeInstance());

    expect(mocks.updateOne).toHaveBeenCalledWith(expect.anything(), {
      $set: expect.objectContaining({
        version: '0.6.0',
        error: 'Inventory timed out',
        alerts: ['Inventory unavailable'],
      }),
    });
  });

  it('detects memory pressure, low disk, and requires sustained GPU temperature >= 85', async () => {
    mocks.resources.mockResolvedValue(
      makeHardware({
        available: 512 * MiB,
        disk: 512 * MiB,
        temp: 86,
      })
    );

    await poll(makeInstance({ hardware: makeHardware({ temp: 70 }) }));

    expect(mocks.updateOne).toHaveBeenCalledWith(expect.anything(), {
      $set: expect.objectContaining({
        alerts: ['Memory pressure', 'Low disk'],
      }),
    });

    vi.clearAllMocks();
    mocks.resources.mockResolvedValue(makeHardware({ temp: 85 }));
    mocks.health.mockResolvedValue('0.6.0');
    mocks.inventory.mockResolvedValue([makeModel()]);
    mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
    stubRecentEvents([]);

    await poll(makeInstance({ hardware: makeHardware({ temp: 85 }) }));

    expect(mocks.updateOne).toHaveBeenCalledWith(expect.anything(), {
      $set: expect.objectContaining({
        alerts: ['GPU temperature'],
      }),
    });
  });

  it('derives Repeated failures, Queue saturated, and High latency from recent events', async () => {
    stubRecentEvents([
      { status: 500, ttft: 15000 },
      { status: 502, ttft: 16000 },
      { status: 503, ttft: 17000 },
      { status: 429, ttft: 18000 },
    ]);

    await poll(makeInstance());

    expect(mocks.findEvents).toHaveBeenCalledWith({
      instanceId: 'inst-1',
      action: { $in: ['gateway', 'playground'] },
      at: { $gt: expect.any(Number) },
    });
    expect(mocks.updateOne).toHaveBeenCalledWith(expect.anything(), {
      $set: expect.objectContaining({
        alerts: ['Repeated failures', 'Queue saturated', 'High latency'],
      }),
    });
  });

  it('does not raise threshold alerts below failure or latency thresholds', async () => {
    stubRecentEvents([
      { status: 500, ttft: 15000 },
      { status: 503, ttft: 20000 },
      { status: 200, ttft: 25000 },
    ]);

    await poll(makeInstance());

    expect(mocks.updateOne).toHaveBeenCalledWith(expect.anything(), {
      $set: expect.objectContaining({
        alerts: [],
      }),
    });
    expect(mocks.dispatchAlert).not.toHaveBeenCalled();
  });

  it('skips recording and alert dispatch when a newer poll already updated the instance', async () => {
    mocks.health.mockRejectedValueOnce(new Error('offline'));
    mocks.updateOne.mockResolvedValueOnce({ matchedCount: 0 });

    await poll(makeInstance());

    expect(mocks.record).not.toHaveBeenCalled();
    expect(mocks.dispatchAlert).not.toHaveBeenCalled();
  });

  it('deduplicates active alerts, forwards remote serverId, and tolerates dispatch failures', async () => {
    const remoteServerId = '65f1a2b3c4d5e6f7a8b9c0d1';
    mocks.resources.mockResolvedValue(
      makeHardware({
        available: 100 * MiB,
        disk: 100 * MiB,
      })
    );
    mocks.dispatchAlert.mockRejectedValueOnce(new Error('webhook down'));

    await poll(
      makeInstance({
        serverId: remoteServerId,
        name: 'GPU Node',
        alerts: ['Memory pressure'],
      })
    );

    expect(mocks.record).toHaveBeenCalledTimes(2);
    expect(mocks.record).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        instanceId: 'inst-1',
        actor: 'monitor',
        action: 'alert',
        error: 'Low disk',
        status: 503,
      })
    );
    expect(mocks.dispatchAlert).toHaveBeenCalledTimes(1);
    expect(mocks.dispatchAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'LLM · GPU Node',
        message: 'Low disk',
        nodeId: remoteServerId,
      }),
      expect.any(Object)
    );
  });

  it('polls every enabled instance in monitor() and continues when one instance fails', async () => {
    const first = makeInstance({ _id: 'inst-1', name: 'Broken' });
    const second = makeInstance({ _id: 'inst-2', name: 'Healthy' });
    mocks.findInstances.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        yield first;
        yield second;
      },
    });
    mocks.updateOne
      .mockRejectedValueOnce(new Error('db write failed'))
      .mockResolvedValueOnce({ matchedCount: 1 });

    await expect(monitor()).resolves.toBeUndefined();

    expect(mocks.findInstances).toHaveBeenCalledWith({ enabled: true });
    expect(mocks.updateOne).toHaveBeenCalledTimes(2);
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        instanceId: 'inst-2',
        action: 'sample',
        status: 200,
      })
    );
  });
});
