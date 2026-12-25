import { resilientFetch } from '@/lib/fetch-utils';
import type { ManagedDatabaseDTO } from '../types';

export type Target = { id: string; name: string; defaultDataRoot?: string };
export type Deployment = ManagedDatabaseDTO & { nodeId: string };
type Inventory = {
  localMachine?: string;
  databases: ManagedDatabaseDTO[];
  defaultDataRoot?: string;
  targets?: Target[];
  unavailable?: string[];
  endpoints?: { id: string; nodeId: string; host: string; port: number; status: string }[];
  canTransfer?: boolean;
  gateway?: boolean;
};

async function read(nodeId: string, signal: AbortSignal, all = false): Promise<Inventory> {
  const response = await resilientFetch(
    '/api/modules/databases?nodeId=' + nodeId + (all ? '&inventory=all' : ''),
    {
      signal,
      cache: 'no-store',
    }
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to load databases');
  return data;
}

export async function loadInventory(target: string, signal: AbortSignal) {
  const current = target === 'all' ? 'hub' : target;
  const base = await read(current, signal, target === 'all');
  const targets = (base.targets ?? []).map((t) => ({ ...t }));
  const unavailable = [...(base.unavailable ?? [])];
  const rows = (data: Inventory, nodeId: string): Deployment[] =>
    (data.databases ?? []).map((db) => ({ ...db, nodeId }));
  const databases = rows(base, current);
  if (target === 'all') {
    // Limit concurrent requests on the shared Fleet tunnel. Preserve host ordering.
    const remote: Deployment[][] = [];
    const queue = targets.entries();
    async function worker() {
      for (const [index, node] of queue) {
        signal.throwIfAborted();
        try {
          const data = await read(node.id, AbortSignal.any([signal, AbortSignal.timeout(10000)]));
          node.defaultDataRoot = data.defaultDataRoot;
          remote[index] = rows(data, node.id);
        } catch {
          signal.throwIfAborted();
          unavailable.push(node.name);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker));
    databases.push(...remote.flat());
  }
  return { ...base, databases, targets, unavailable };
}
