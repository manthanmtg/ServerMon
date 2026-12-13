import AlertChannel from '@/models/AlertChannel';
import AlertSubscription from '@/models/AlertSubscription';
import FleetLogEvent from '@/models/FleetLogEvent';
import { dispatchAlert, type AlertDispatchDeps } from '@/lib/fleet/alerts';
import { record, store } from './store';
import { failure } from './errors';
import { provider } from './provider';
import { MiB, type Instance } from './contract';

export async function poll(i: Instance) {
  const { instances, events } = await store();
  const adapter = provider(i);
  const checked = Date.now();
  const h = await adapter.resources().catch(() => undefined);
  const state: Partial<Instance> = { checked, hardware: h };
  const alerts: string[] = [];
  try {
    state.version = await adapter.health();
    state.models = await adapter.inventory(i.models);
    state.seen = Date.now();
    state.error = '';
    if (!h) state.error = 'Resource observations unavailable';
    if (state.models.some((m) => !m.capabilities.length))
      state.error = 'Some model capabilities unavailable';
  } catch (e) {
    state.error = failure(e).message;
    alerts.push(state.version ? 'Inventory unavailable' : 'Offline');
  }
  if (h?.available != null && h.available < i.ramReserve * MiB) alerts.push('Memory pressure');
  if (h?.disk != null && h.disk < i.diskReserve * MiB) alerts.push('Low disk');
  if (h?.temp != null && h.temp >= 85 && (i.hardware?.temp ?? 0) >= 85)
    alerts.push('GPU temperature');
  const recent = await events
    .find({
      instanceId: i._id,
      action: { $in: ['gateway', 'playground'] },
      at: { $gt: checked - 300000 },
    })
    .sort({ at: -1 })
    .limit(100)
    .toArray();
  if (recent.filter((r) => r.status >= 500).length >= 3) alerts.push('Repeated failures');
  if (recent.some((r) => r.status === 429)) alerts.push('Queue saturated');
  if (recent.filter((r) => (r.ttft ?? 0) > 15000).length >= 3) alerts.push('High latency');
  state.alerts = alerts;
  const changed = await instances.updateOne(
    { _id: i._id, $or: [{ checked: { $lte: checked } }, { checked: { $exists: false } }] },
    { $set: state }
  );
  if (!changed.matchedCount) return;
  await record({
    instanceId: i._id,
    actor: 'monitor',
    action: 'sample',
    hardware: h,
    status: state.error ? 503 : 200,
    error: state.error,
    detail: state.models
      ?.filter((m) => m.loaded)
      .map((m) => m.name)
      .join(', '),
  });
  for (const message of alerts.filter((a) => !i.alerts?.includes(a))) {
    await record({
      instanceId: i._id,
      actor: 'monitor',
      action: 'alert',
      error: message,
      status: 503,
    });
    await dispatchAlert(
      {
        title: 'LLM · ' + i.name,
        message,
        eventKind: 'llm.alert',
        nodeId: i.serverId === 'hub' ? undefined : i.serverId,
        severity: 'warn',
      },
      { AlertChannel, AlertSubscription, FleetLogEvent } as unknown as AlertDispatchDeps
    ).catch(failure);
  }
}
export async function monitor() {
  const { instances } = await store();
  for await (const i of instances.find({ enabled: true })) await poll(i).catch(failure);
}
