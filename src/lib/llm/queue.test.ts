/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Fault } from './errors';
import { MiB, type Endpoint, type Hardware, type Instance } from './contract';
import { acquire, active, admit } from './queue';

let instanceCounter = 0;

function makeHardware(overrides: Partial<Hardware> = {}): Hardware {
  return {
    ram: 16384 * MiB,
    available: 4096 * MiB,
    disk: 20480 * MiB,
    cpu: 25,
    gpu: null,
    vram: null,
    used: null,
    temp: null,
    power: null,
    device: null,
    service: 'active',
    managed: false,
    installable: false,
    config: '',
    release: '',
    ...overrides,
  };
}

function makeInstance(overrides: Partial<Instance> = {}): Instance {
  instanceCounter += 1;
  return {
    _id: `queue-test-instance-${instanceCounter}`,
    provider: 'ollama',
    serverId: 'hub',
    port: 11434,
    name: 'Local Ollama',
    enabled: true,
    maintenance: false,
    maxLoaded: 1,
    ramReserve: 512,
    diskReserve: 1024,
    context: 4096,
    output: 1024,
    temperature: 0.7,
    keep: 5,
    timeout: 30,
    concurrency: 1,
    queue: 2,
    models: [],
    hardware: makeHardware(),
    ...overrides,
  };
}

function makeEndpoint(instanceId: string, overrides: Partial<Endpoint> = {}): Endpoint {
  return {
    _id: 'ep-1',
    name: 'Default Endpoint',
    slug: 'default-endpoint',
    description: '',
    owner: 'ops',
    enabled: true,
    instanceId,
    model: 'qwen:7b',
    alias: 'default-endpoint',
    protocol: 'openai',
    rpm: 30,
    daily: 1000,
    ips: [],
    overrides: ['temperature', 'output'],
    context: 4096,
    output: 1024,
    temperature: 0.7,
    keep: 5,
    timeout: 30,
    concurrency: 1,
    queue: 2,
    created: 1700000000000,
    ...overrides,
  };
}

async function expectFault(promise: Promise<unknown>, message: string, status: number) {
  await expect(promise).rejects.toMatchObject({
    name: 'Error',
    message,
    status,
  });
  await expect(promise).rejects.toBeInstanceOf(Fault);
}

describe('LLM request queue', () => {
  const releases: Array<() => void> = [];

  beforeEach(() => {
    releases.length = 0;
  });

  afterEach(() => {
    while (releases.length > 0) {
      releases.pop()?.();
    }
    vi.useRealTimers();
  });

  describe('admit', () => {
    it('allows enabled instances with sufficient reserves or missing hardware telemetry', () => {
      const noHardware = makeInstance({ hardware: undefined });
      const atBoundary = makeInstance({
        ramReserve: 512,
        diskReserve: 1024,
        hardware: makeHardware({ available: 512 * MiB, disk: 1024 * MiB }),
      });

      expect(() => admit(noHardware)).not.toThrow();
      expect(() => admit(atBoundary)).not.toThrow();
    });

    it('rejects disabled or maintenance instances with 503 Fault', () => {
      const disabled = makeInstance({ enabled: false });
      const maintenance = makeInstance({ maintenance: true });

      expect(() => admit(disabled)).toThrowError(
        new Fault('Instance disabled or in maintenance', 503)
      );
      expect(() => admit(maintenance)).toThrowError(
        new Fault('Instance disabled or in maintenance', 503)
      );
    });

    it('rejects instances below memory or disk reserves with 503 Fault', () => {
      const lowMemory = makeInstance({
        ramReserve: 512,
        hardware: makeHardware({ available: 512 * MiB - 1 }),
      });
      const lowDisk = makeInstance({
        diskReserve: 1024,
        hardware: makeHardware({ disk: 1024 * MiB - 1 }),
      });

      expect(() => admit(lowMemory)).toThrowError(new Fault('Memory reserve reached', 503));
      expect(() => admit(lowDisk)).toThrowError(new Fault('Disk reserve reached', 503));
    });

    it('ignores negative disk only when diskReserve is 0 and not writing', () => {
      const inst = makeInstance({
        diskReserve: 0,
        hardware: makeHardware({ disk: -1 }),
      });

      expect(() => admit(inst, false)).not.toThrow();
      expect(() => admit(inst, true)).toThrowError(new Fault('Disk reserve reached', 503));
    });
  });

  describe('acquire and active', () => {
    it('throws synchronously when admission fails or signal is already aborted', () => {
      const disabled = makeInstance({ enabled: false });
      const healthy = makeInstance();
      const controller = new AbortController();
      controller.abort(new Error('Caller cancelled'));

      expect(() => acquire(disabled, new AbortController().signal)).toThrowError(
        new Fault('Instance disabled or in maintenance', 503)
      );
      expect(() => acquire(healthy, controller.signal)).toThrow('Caller cancelled');
    });

    it('tracks active slots, makes release idempotent, and removes drained lanes', async () => {
      const inst = makeInstance({ concurrency: 2 });
      const ac = new AbortController();

      const releaseOne = await acquire(inst, ac.signal);
      const releaseTwo = await acquire(inst, ac.signal);
      expect(active()[inst._id]).toBe(2);

      // Double-releasing the first lease must not free the second slot.
      releaseOne();
      releaseOne();
      expect(active()[inst._id]).toBe(1);

      releaseTwo();
      expect(active()[inst._id]).toBeUndefined();
    });

    it('queues requests beyond instance concurrency and prioritizes normal over low waiters', async () => {
      const inst = makeInstance({ concurrency: 1, queue: 3 });
      const order: string[] = [];

      const releaseFirst = await acquire(inst, new AbortController().signal);
      const lowWaiter = acquire(inst, new AbortController().signal, undefined, true).then(
        (release) => {
          order.push('low');
          releases.push(release);
          return release;
        }
      );
      const normalFirst = acquire(inst, new AbortController().signal, undefined, false).then(
        (release) => {
          order.push('normal-1');
          releases.push(release);
          return release;
        }
      );
      const normalSecond = acquire(inst, new AbortController().signal, undefined, false).then(
        (release) => {
          order.push('normal-2');
          releases.push(release);
          return release;
        }
      );

      releaseFirst();
      const r1 = await normalFirst;
      r1();
      const r2 = await normalSecond;
      r2();
      const r3 = await lowWaiter;
      r3();

      expect(order).toEqual(['normal-1', 'normal-2', 'low']);
      expect(active()[inst._id]).toBeUndefined();
    });

    it('enforces per-endpoint concurrency while letting other endpoints proceed', async () => {
      const inst = makeInstance({ concurrency: 2, queue: 4 });
      const epA = makeEndpoint(inst._id, { _id: 'ep-a', concurrency: 1, queue: 2 });
      const epB = makeEndpoint(inst._id, { _id: 'ep-b', concurrency: 1, queue: 2 });
      const started: string[] = [];

      const releaseA1 = await acquire(inst, new AbortController().signal, epA);
      const pendingA2 = acquire(inst, new AbortController().signal, epA).then((release) => {
        started.push('ep-a-2');
        return release;
      });
      const releaseB1 = await acquire(inst, new AbortController().signal, epB);
      started.push('ep-b-1');

      expect(active()[inst._id]).toBe(2);
      expect(started).toEqual(['ep-b-1']);

      releaseB1();
      // ep-a is still at its endpoint concurrency cap (1) even though instance has a free slot.
      await Promise.resolve();
      expect(active()[inst._id]).toBe(1);
      expect(started).toEqual(['ep-b-1']);

      releaseA1();
      const releaseA2 = await pendingA2;
      expect(started).toEqual(['ep-b-1', 'ep-a-2']);
      releaseA2();
      expect(active()[inst._id]).toBeUndefined();
    });

    it('rejects with 429 Fault when instance or endpoint queue limit is full', async () => {
      const inst = makeInstance({ concurrency: 1, queue: 1 });
      const releaseFirst = await acquire(inst, new AbortController().signal);
      const queued = acquire(inst, new AbortController().signal);

      await expectFault(acquire(inst, new AbortController().signal), 'Queue full', 429);

      releaseFirst();
      const releaseSecond = await queued;
      releaseSecond();

      const instEp = makeInstance({ concurrency: 2, queue: 5 });
      const ep = makeEndpoint(instEp._id, { _id: 'ep-cap', concurrency: 1, queue: 1 });
      const releaseEp1 = await acquire(instEp, new AbortController().signal, ep);
      const queuedEp2 = acquire(instEp, new AbortController().signal, ep);

      await expectFault(acquire(instEp, new AbortController().signal, ep), 'Queue full', 429);

      releaseEp1();
      const releaseEp2 = await queuedEp2;
      releaseEp2();
    });

    it('cancels waiting requests when aborted without blocking subsequent waiters', async () => {
      const inst = makeInstance({ concurrency: 1, queue: 2 });
      const abortController = new AbortController();

      const releaseFirst = await acquire(inst, new AbortController().signal);
      const cancelled = acquire(inst, abortController.signal);
      const next = acquire(inst, new AbortController().signal);

      abortController.abort();
      await expectFault(cancelled, 'Queue wait cancelled or timed out', 503);

      releaseFirst();
      const releaseNext = await next;
      releaseNext();
      expect(active()[inst._id]).toBeUndefined();
    });

    it('times out queued requests using the smallest of instance, endpoint, and 60s caps', async () => {
      vi.useFakeTimers();

      const inst = makeInstance({ concurrency: 1, queue: 3, timeout: 120 });
      const epShort = makeEndpoint(inst._id, { _id: 'ep-short', concurrency: 1, timeout: 10 });
      const epLong = makeEndpoint(inst._id, { _id: 'ep-long', concurrency: 1, timeout: 120 });

      const releaseFirst = await acquire(inst, new AbortController().signal);
      const shortWait = acquire(inst, new AbortController().signal, epShort);
      const longWait = acquire(inst, new AbortController().signal, epLong);

      const shortAssertion = expectFault(shortWait, 'Queue wait cancelled or timed out', 503);
      const longAssertion = expectFault(longWait, 'Queue wait cancelled or timed out', 503);

      await vi.advanceTimersByTimeAsync(10_000);
      await shortAssertion;

      await vi.advanceTimersByTimeAsync(50_000);
      await longAssertion;

      releaseFirst();
      expect(active()[inst._id]).toBeUndefined();
    });
  });
});
