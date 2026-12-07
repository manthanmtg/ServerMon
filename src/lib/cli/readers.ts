import { z } from 'zod';
import connectDB from '@/lib/db';
import { deriveNodeStatus } from '@/lib/fleet/status';
import { getHealthSnapshot } from '@/lib/health-snapshot';
import Node from '@/models/Node';
import type { INode } from '@/models/Node';
import { NODE_STATUSES } from '@/lib/fleet/enums';
import { CliError, nodeListInput, nodeSlug } from './contract';

export const readCliHealth = getHealthSnapshot;

const nodeFields = {
  _id: 0,
  slug: 1,
  name: 1,
  status: 1,
  tunnelStatus: 1,
  lastSeen: 1,
  pairingVerifiedAt: 1,
  'maintenance.enabled': 1,
  'lastError.occurredAt': 1,
  'metrics.cpuLoad': 1,
  'metrics.ramUsed': 1,
  'metrics.uptime': 1,
  'metrics.capturedAt': 1,
} as const;

type NodeSnapshot = Pick<
  INode,
  | 'slug'
  | 'name'
  | 'status'
  | 'tunnelStatus'
  | 'lastSeen'
  | 'pairingVerifiedAt'
  | 'maintenance'
  | 'lastError'
  | 'metrics'
>;

function toCliNode(node: NodeSnapshot, now: Date) {
  return {
    slug: node.slug,
    name: node.name,
    status: deriveNodeStatus({
      lastSeen: node.lastSeen,
      tunnelStatus: node.tunnelStatus,
      maintenanceEnabled: node.maintenance?.enabled === true,
      disabled: node.status === 'disabled',
      unpaired: !node.pairingVerifiedAt && node.status === 'unpaired',
      lastError: node.lastError,
      now,
    }),
    lastSeen: node.lastSeen?.toISOString() ?? null,
    metrics: node.metrics?.capturedAt
      ? {
          cpuLoad: node.metrics.cpuLoad ?? null,
          ramUsedBytes: node.metrics.ramUsed ?? null,
          uptimeSeconds: node.metrics.uptime ?? null,
          capturedAt: node.metrics.capturedAt.toISOString(),
        }
      : null,
  };
}

type ListInput = z.output<typeof nodeListInput>;
const cursorSchema = z.strictObject({ slug: nodeSlug, status: z.enum(NODE_STATUSES).nullable() });

function cursorStart(cursor: string, status: ListInput['status']) {
  try {
    const decoded = Buffer.from(cursor, 'base64url');
    if (decoded.toString('base64url') === cursor) {
      const result = cursorSchema.safeParse(JSON.parse(decoded.toString('utf8')));
      if (result.success && result.data.status === (status ?? null)) return result.data.slug;
    }
  } catch {
    // Invalid cursor encodings share one public error.
  }
  throw new CliError('INVALID_INPUT', 'The cursor is invalid for this status filter.', ['cursor']);
}

export async function listCliNodes({ status, cursor, limit }: ListInput) {
  const after = cursor ? cursorStart(cursor, status) : undefined;
  await connectDB();
  const query = Node.find(after ? { slug: { $gt: after } } : {}, nodeFields)
    .sort({ slug: 1 })
    .maxTimeMS(5000)
    .lean<NodeSnapshot[]>();
  if (!status) query.limit(limit + 1);

  const now = new Date();
  const rows = query.cursor();
  const data: ReturnType<typeof toCliNode>[] = [];
  let nextCursor: string | null = null;

  try {
    for await (const row of rows) {
      const node = toCliNode(row, now);
      if (status && node.status !== status) continue;
      if (data.length === limit) {
        nextCursor = Buffer.from(
          JSON.stringify({ slug: data[data.length - 1].slug, status: status ?? null })
        ).toString('base64url');
        break;
      }
      data.push(node);
    }
  } finally {
    await rows.close();
  }

  return { data, nextCursor };
}

export async function getCliNode(slug: string) {
  await connectDB();
  const row = await Node.findOne({ slug }, nodeFields).maxTimeMS(5000).lean<NodeSnapshot>();
  return row ? toCliNode(row, new Date()) : null;
}
