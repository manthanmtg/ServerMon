import { randomUUID } from 'node:crypto';
import type { Conversation } from './playground';
import connectDB from '@/lib/db';
import {
  getFleetLogRetentionDays,
  getMetricsSampleRetentionDays,
  retentionUntilFromDays,
} from '@/lib/fleet/logRetention';
import type { Instance, Endpoint, Key, Event, Job, Suite } from './contract';

type Expiry = { expiresAt: Date };
async function open() {
  const db = (await connectDB()).connection.db!;
  const conversations = db.collection<Conversation>('llmConversations');
  const presets = db.collection<Suite>('llmSuites');
  const instances = db.collection<Instance>('llmInstances');
  const endpoints = db.collection<Endpoint>('llmEndpoints');
  const keys = db.collection<Key & { hash: string }>('llmKeys');
  const jobs = db.collection<Job & { lock?: string; expiresAt?: Date }>('llmJobs');
  const events = db.collection<Event & Expiry>('llmEvents');
  const counters = db.collection<{ _id: string; count: number } & Expiry>('llmCounters');
  await Promise.all([
    presets.createIndex({ actor: 1, name: 1, version: -1 }, { unique: true }),
    instances.createIndex({ serverId: 1, port: 1 }, { unique: true }),
    endpoints.createIndex({ slug: 1 }, { unique: true }),
    endpoints.createIndex({ instanceId: 1, model: 1 }),
    keys.createIndex({ hash: 1 }, { unique: true }),
    keys.createIndex({ endpointId: 1 }),
    jobs.createIndex({ lock: 1 }, { sparse: true, unique: true }),
    jobs.createIndex({ created: -1 }),
    events.createIndex({ at: -1 }),
    events.createIndex({ instanceId: 1, at: -1 }),
    ...[jobs, events, counters].map((c) =>
      c.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    ),
  ]);
  return { conversations, instances, endpoints, keys, jobs, events, counters, presets };
}
let connection: ReturnType<typeof open> | undefined;
export function store() {
  return (connection ??= open().catch((e) => {
    connection = undefined;
    throw e;
  }));
}
export async function record(event: Omit<Event, '_id' | 'at'> & { _id?: string }) {
  const expiresAt = retentionUntilFromDays(
    event.action === 'sample' ? getMetricsSampleRetentionDays() : getFleetLogRetentionDays()
  );
  await (
    await store()
  ).events.insertOne({ _id: randomUUID(), at: Date.now(), expiresAt, ...event });
}
export async function quota(id: string, rpm: number, daily: number) {
  const { counters } = await store();
  for (const [window, limit] of [
    [60000, rpm],
    [86400000, daily],
  ]) {
    const slot = Math.floor(Date.now() / window);
    const count = await counters.findOneAndUpdate(
      { _id: [id, window, slot].join('/') },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((slot + 2) * window) } },
      { upsert: true, returnDocument: 'after' }
    );
    if (!count || count.count > limit) return false;
  }
  return true;
}
