import { z } from 'zod';
import connectDB from '@/lib/db';
import ManagedDatabase from '@/models/ManagedDatabase';
import { previewRequest } from '@/modules/databases/preview';
import { previewEngine } from './previewEngine';
import { engineInput, inspect, requireState } from './runtime';

export const previewId = z.string().regex(/^[a-f0-9]{24}$/);
const command = z.strictObject({ id: previewId, actor: previewId, request: previewRequest });
const active = new Set<string>();

// Resolve the instance again on the executing host. A hub cannot use a Fleet
// request to read an instance managed by the node's own ServerMon.
export async function executePreview(value: unknown, owner: 'local' | 'fleet') {
  const { id, request } = command.parse(value);
  requireState(active.size < 4 && !active.has(id), 'Explorer busy. Retry in a moment.', 429);
  active.add(id);
  try {
    await connectDB();
    const db = await ManagedDatabase.findOne({
      _id: id,
      owner,
      status: 'running',
      sslMode: 'require',
      restoring: { $ne: true },
      retiredAt: { $exists: false },
      'operation.state': { $nin: ['queued', 'running', 'interrupted'] },
    });
    requireState(
      db?.containerId && (await inspect(db))?.State.Running,
      'Database unavailable or busy'
    );
    return await previewEngine(engineInput(db), request);
  } finally {
    active.delete(id);
  }
}
