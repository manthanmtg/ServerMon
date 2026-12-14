import { createHash, randomUUID } from 'node:crypto';
import { getFleetLogRetentionDays, retentionUntilFromDays } from '@/lib/fleet/logRetention';
import {
  type Job,
  type JobInput,
  type Instance,
  type Result,
  serviceOps,
  suites,
  tag,
} from './contract';
import { provider, checked, frames, stats, hasOutput } from './provider';
import { active, admit, acquire } from './queue';
import { failure, Fault } from './errors';
import { record, store } from './store';
import { monitor, poll } from './monitor';

const expiry = () => retentionUntilFromDays(getFleetLogRetentionDays());
export function serviceJob(op: Job['op']) {
  return serviceOps.some((s) => op === s);
}
export async function enqueue(i: Instance, input: JobInput, actor: string) {
  const { jobs, endpoints } = await store();
  const { op, model, destination, benchmark } = input;
  if (!i.enabled) throw new Fault('Enable the instance first');
  if (serviceJob(op) || ['delete', 'unload'].includes(op)) {
    if (!input.confirmed) throw new Fault('Confirmation required');
    if (active()[i._id]) throw new Fault('Instance has active requests', 409);
  }
  if (!serviceJob(op)) {
    if (!model) throw new Fault('Model required');
    const m = i.models.find((m) => m.name === model);
    if (op !== 'pull' && (!m || m.remote)) throw new Fault('Select an installed local model');
    if (
      ['copy', 'create'].includes(op) &&
      (!destination ||
        i.models.some((x) => x.name === destination || x.name === destination + ':latest'))
    )
      throw new Fault('Choose a new destination tag');
    if (op === 'delete' && (await endpoints.findOne({ instanceId: i._id, model })))
      throw new Fault('Remove dependent endpoints first', 409);
    if (op === 'benchmark') {
      if (!benchmark || !m?.capabilities.includes('completion'))
        throw new Fault('Select a chat model and a suite');
      if (benchmark.suite !== 'Custom')
        benchmark.prompt = suites[benchmark.suite as keyof typeof suites];
      if (benchmark.context > i.context || benchmark.output > i.output)
        throw new Fault('Benchmark exceeds instance limits');
    }
    if (!['unload', 'delete'].includes(op)) admit(i, true);
  }
  if ((await jobs.countDocuments({ lock: { $exists: true } }, { limit: 32 })) >= 32)
    throw new Fault('Job queue full', 429);
  const _id = randomUUID();
  await jobs.insertOne({
    ...input,
    _id,
    actor,
    lock: i._id + ':' + (serviceJob(op) ? 'service' : model?.replace(/:latest$/, '')),
    state: 'queued',
    created: Date.now(),
  });
  return _id;
}
async function runBenchmark(i: Instance, j: Job, signal: AbortSignal) {
  const { jobs } = await store();
  const b = j.benchmark!;
  const adapter = provider(i);
  const m = i.models.find((m) => m.name === j.model)!;
  const results: Result[] = [];
  const revision = 'v1-' + createHash('sha256').update(b.prompt).digest('hex').slice(0, 8);
  const filter = { _id: j._id };
  await jobs.updateOne(filter, {
    $set: { revision, digest: m.digest, quant: m.quant, version: i.version, hardware: i.hardware },
  });
  for (let n = 0; n < b.repetitions; n++) {
    const latest = await (await store()).instances.findOne({ _id: i._id });
    if (!latest) throw new Fault('Instance removed');
    const release = await acquire(latest, signal, undefined, true);
    const result: Result = { at: Date.now() };
    try {
      const runSignal = AbortSignal.any([signal, AbortSignal.timeout(i.timeout * 1000)]);
      const options = { num_ctx: b.context, num_predict: b.output, temperature: 0 };
      await (
        await checked(
          await adapter.manage!(
            'generate',
            { model: m.name, stream: false, keep_alive: b.mode === 'cold' ? 0 : '5m', options },
            runSignal
          )
        )
      ).json();
      const measure = async () => {
        const h = await adapter.resources();
        if (h.ram != null && h.available != null)
          result.ram = Math.max(result.ram ?? 0, h.ram - h.available);
        if (h.used != null) result.vram = Math.max(result.vram ?? 0, h.used);
      };
      await measure().catch(failure);
      const start = Date.now();
      const response = await checked(
        await adapter.infer(
          'chat',
          {
            model: m.name,
            messages: [{ role: 'user', content: b.prompt }],
            stream: true,
            options,
            keep_alive: i.keep + 'm',
            ...(b.suite === 'JSON' ? { format: 'json' } : {}),
          },
          runSignal,
          j._id
        )
      );
      let answer = '',
        last = start;
      for await (const f of frames(response, 90000, runSignal)) {
        if (hasOutput(f) && result.ttft == null) result.ttft = Date.now() - start;
        answer += f.message?.content ?? '';
        if (Date.now() - last > 2000) {
          last = Date.now();
          await measure().catch(failure);
        }
        if (f.done) {
          Object.assign(result, stats(f));
          result.duration = Date.now() - start;
          break;
        }
      }
      if (result.duration == null) throw new Fault('Incomplete response', 502);
      await measure().catch(failure);
      result.answer = answer.slice(0, 6000);
      if (b.suite === 'JSON') {
        try {
          const json = JSON.parse(answer);
          result.valid = json.status === 'ok' && json.count === 3 && Object.keys(json).length === 2;
        } catch {
          result.valid = false;
        }
      }
    } catch (e) {
      result.error = failure(e).message;
    } finally {
      release();
    }
    results.push(result);
    await jobs.updateOne(filter, {
      $set: { results, progress: results.length + ' / ' + b.repetitions + ' runs' },
    });
    signal.throwIfAborted();
  }
  if (results.every((r) => r.error)) throw new Fault('All repetitions failed', 502);
}
async function execute(j: Job, i: Instance, signal: AbortSignal) {
  const { jobs, endpoints } = await store();
  const adapter = provider(i);
  const { op, model } = j;
  if (op === 'benchmark') return runBenchmark(i, j, signal);
  const manage = adapter.manage;
  if (!manage) throw new Fault('Provider is read-only');
  const progress = async (progress: string) =>
    jobs.updateOne(
      { _id: j._id },
      { $set: { progress }, $push: { log: { at: Date.now(), progress } } }
    );
  if (serviceJob(op)) {
    await progress(op + ' · ' + (i.hardware?.release || 'systemd'));
    if (active()[i._id]) throw new Fault('Instance has active requests', 409);
    const response = await checked(
      await manage(op as (typeof serviceOps)[number], { ...i, models: [] }, signal)
    );
    let status = '';
    for await (const frame of frames(response, 1000000, signal)) {
      status = frame.status ?? '';
      await progress(status);
    }
    if (status !== 'success') throw new Fault(status || 'Incomplete service operation', 502);
    return;
  }
  tag.parse(model);
  if (
    ['copy', 'create'].includes(op) &&
    i.models.some((x) => x.name === j.destination || x.name === j.destination + ':latest')
  )
    throw new Fault('Destination already exists', 409);
  if (['delete', 'unload'].includes(op) && active()[i._id])
    throw new Fault('Instance has active requests', 409);
  if (op === 'delete' && (await endpoints.findOne({ instanceId: i._id, model })))
    throw new Fault('Model is in use', 409);
  if (op === 'pull' || op === 'create') {
    admit(i, true);
    const layers = new Map<string, { digest: string; completed: number; total: number }>();
    const payload =
      op === 'pull'
        ? { model, stream: true }
        : {
            model: j.destination,
            from: model,
            system: j.system,
            parameters: { temperature: j.temperature },
            stream: true,
          };
    const response = await checked(await manage(op, payload, signal));
    let last = 0,
      success = false;
    for await (const f of frames(response, 180000, signal)) {
      if (f.digest && f.total != null)
        layers.set(f.digest, { digest: f.digest, total: f.total, completed: f.completed ?? 0 });
      success = f.status === 'success';
      if (success || Date.now() - last > 400) {
        last = Date.now();
        await jobs.updateOne(
          { _id: j._id },
          { $set: { progress: f.status, layers: [...layers.values()] } }
        );
      }
    }
    if (!success)
      throw new Fault('Incomplete download or creation. Partial layers may remain.', 502);
    return;
  }
  if (op === 'load' || op === 'unload') {
    const release = op === 'load' ? await acquire(i, signal) : undefined;
    try {
      await (
        await checked(
          await manage(
            'generate',
            {
              model,
              keep_alive: op === 'load' ? i.keep + 'm' : 0,
              stream: false,
              options: { num_ctx: i.context },
            },
            signal
          )
        )
      ).json();
    } finally {
      release?.();
    }
  } else {
    const r = await checked(
      await manage(
        op === 'copy' ? 'copy' : 'delete',
        op === 'copy' ? { source: model, destination: j.destination } : { model },
        signal
      )
    );
    await r.body?.cancel();
  }
}
const controllers = new Map<string, AbortController>();
export function cancelJob(id: string) {
  controllers.get(id)?.abort();
}
async function run(j: Job) {
  const { instances, jobs } = await store();
  const ctrl = new AbortController();
  controllers.set(j._id, ctrl);
  const filter = { _id: j._id };
  const timer = setInterval(
    () =>
      void jobs
        .findOne(filter, { projection: { state: 1 } })
        .then((doc) => {
          if (doc?.state === 'cancelling') ctrl.abort();
        })
        .catch(failure),
    750
  );
  let state: Job['state'] = 'succeeded',
    error = '',
    polledInstance: Instance | null = null;
  try {
    const i = await instances.findOne({ _id: j.instanceId, enabled: true });
    if (!i) throw new Fault('Instance unavailable');
    polledInstance = i;
    await execute(j, i, AbortSignal.any([ctrl.signal, AbortSignal.timeout(3600000)]));
  } catch (e) {
    state = 'failed';
    error = failure(e).message;
  } finally {
    clearInterval(timer);
    controllers.delete(j._id);
  }
  if (ctrl.signal.aborted) {
    state = 'cancelled';
    error = j.op === 'pull' ? 'Partial layers may remain. Pull again to resume.' : '';
  }
  await jobs.updateOne(filter, {
    $set: { state, error, finished: Date.now(), expiresAt: expiry() },
    $unset: { lock: '' },
  });
  await record({
    instanceId: j.instanceId,
    model: j.model,
    actor: j.actor,
    action: j.op,
    status: state === 'succeeded' ? 200 : state === 'cancelled' ? 499 : 500,
    error,
    detail: j._id,
  });
  if (polledInstance) await poll(polledInstance).catch(failure);
}
export async function reconcile() {
  const { jobs } = await store();
  await jobs.updateMany(
    { state: { $in: ['running', 'cancelling'] } },
    {
      $set: {
        state: 'interrupted',
        finished: Date.now(),
        error: 'Server restarted. Inspect inventory before retrying.',
        expiresAt: expiry(),
      },
      $unset: { lock: '' },
    }
  );
}
export function startLLM() {
  let busy = false,
    initialized = false,
    polling = false,
    last = 0;
  const activeJobs = new Set<string>();
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      if (!initialized) {
        await reconcile();
        initialized = true;
      }
      if (!polling && Date.now() - last > 60000) {
        polling = true;
        last = Date.now();
        void monitor()
          .catch(failure)
          .finally(() => {
            polling = false;
          });
      }
      if (activeJobs.size >= 3) return;
      const { jobs } = await store();
      const j = await jobs.findOneAndUpdate(
        { state: 'queued', instanceId: { $nin: [...activeJobs] } },
        { $set: { state: 'running', started: Date.now() } },
        { sort: { created: 1 }, returnDocument: 'after' }
      );
      if (j) {
        activeJobs.add(j.instanceId);
        void run(j)
          .catch(failure)
          .finally(() => activeJobs.delete(j.instanceId));
      }
    } finally {
      busy = false;
    }
  };
  setInterval(() => void tick().catch(failure), 1500).unref();
}
