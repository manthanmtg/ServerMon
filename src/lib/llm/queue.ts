import { Fault } from './errors';
import { MiB, type Instance, type Endpoint } from './contract';
type Waiter = { endpoint?: Endpoint; run: () => void; low: boolean };
type Lane = { active: string[]; waiting: Waiter[] };
const shared = globalThis as typeof globalThis & { llmLanes?: Map<string, Lane> };
const lanes = (shared.llmLanes ??= new Map<string, Lane>());
export function active() {
  return Object.fromEntries([...lanes].map(([id, lane]) => [id, lane.active.length]));
}
export function admit(i: Instance, writing = false) {
  if (!i.enabled || i.maintenance) throw new Fault('Instance disabled or in maintenance', 503);
  const h = i.hardware;
  if (h?.available != null && h.available < i.ramReserve * MiB)
    throw new Fault('Memory reserve reached', 503);
  if (h?.disk != null && h.disk < i.diskReserve * MiB && (writing || i.diskReserve > 0))
    throw new Fault('Disk reserve reached', 503);
}
export function acquire(
  i: Instance,
  signal: AbortSignal,
  e?: Endpoint,
  low = false
): Promise<() => void> {
  admit(i);
  signal.throwIfAborted();
  const lane: Lane = lanes.get(i._id) ?? { active: [], waiting: [] };
  lanes.set(i._id, lane);
  function free(endpoint?: Endpoint) {
    return (
      lane.active.length < i.concurrency &&
      (!endpoint || lane.active.filter((x) => x === endpoint._id).length < endpoint.concurrency)
    );
  }
  return new Promise((resolve, reject) => {
    const key = e?._id ?? '';
    const remove = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      lane.waiting = lane.waiting.filter((w) => w !== waiter);
    };
    const cancel = () => {
      remove();
      reject(new Fault('Queue wait cancelled or timed out', 503));
    };
    const waiter: Waiter = {
      endpoint: e,
      low,
      run() {
        remove();
        lane.active.push(key);
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          lane.active.splice(lane.active.indexOf(key), 1);
          const next = lane.waiting.find((w) => free(w.endpoint));
          next?.run();
          if (!lane.active.length && !lane.waiting.length) lanes.delete(i._id);
        });
      },
    };
    const timer = setTimeout(cancel, Math.min(i.timeout, e?.timeout ?? 60, 60) * 1000);
    if (free(e)) return waiter.run();
    if (
      lane.waiting.length >= i.queue ||
      (e && lane.waiting.filter((w) => w.endpoint?._id === key).length >= e.queue)
    ) {
      remove();
      reject(new Fault('Queue full', 429));
      return;
    }
    lane.waiting.push(waiter);
    lane.waiting.sort((a, b) => Number(a.low) - Number(b.low));
    signal.addEventListener('abort', cancel, { once: true });
  });
}
