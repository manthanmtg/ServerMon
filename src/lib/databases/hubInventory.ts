import { hostname } from 'node:os';
import { z } from 'zod';
import type { ManagedDatabaseDTO } from '@/modules/databases/types';
import type { GatewayEndpoint } from './gateway';

const inventory = z.object({
  type: z.literal('inventory'),
  name: z.string().min(1).max(64),
  endpoints: z
    .array(
      z.object({
        id: z.string().regex(/^[a-f0-9]{24}$/),
        host: z.hostname(),
        port: z.number().int().min(1024).max(65535),
        status: z.enum(['listening', 'offline', 'blocked', 'draining']),
        tlsMode: z.enum(['letsencrypt', 'private']).optional(),
        tlsExpiresAt: z.iso.datetime().optional(),
        renewalFailed: z.boolean().optional(),
        allowAll: z.boolean().optional(),
        firewall: z.enum(['managed', 'missing', 'unavailable']).optional(),
        lastExternalConnectionAt: z.iso.datetime().optional(),
        srv: z
          .object({
            mode: z.enum(['manual', 'cloudflare']),
            state: z.enum(['pending', 'verified', 'conflict', 'unavailable']),
            checkedAt: z.iso.datetime().optional(),
          })
          .optional(),
        connections: z.number().int().nonnegative(),
      })
    )
    .max(4096),
});

export function hubInventory(nodeId: string, endpoints: GatewayEndpoint[]) {
  const label = hostname().split('.')[0];
  return {
    type: 'inventory',
    name: label ? label[0].toUpperCase() + label.slice(1, 64) : 'Fleet hub',
    endpoints: endpoints
      .filter((e) => e.nodeId === nodeId)
      .map(
        ({
          id,
          host,
          port,
          status,
          connections,
          allowAll,
          firewall,
          lastExternalConnectionAt,
          srv,
          tlsMode,
          tlsExpiresAt,
          renewalFailed,
        }) => ({
          id,
          host,
          port,
          status,
          connections,
          ...(firewall ? { firewall } : {}),
          ...(lastExternalConnectionAt ? { lastExternalConnectionAt } : {}),
          ...(allowAll ? { allowAll } : {}),
          ...(tlsMode ? { tlsMode, tlsExpiresAt, renewalFailed } : {}),
          ...(srv ? { srv } : {}),
        })
      ),
  };
}

// The tunnel worker and Next.js routes can have separate module caches.
// Never persist routes or reuse a previous connection's endpoint status.
type Session = { nodeId: string; url?: string; updated: number; data?: z.infer<typeof inventory> };
const runtime = globalThis as typeof globalThis & { databaseHubInventory?: Session };

export function openInventory(nodeId: string, hubOrigin?: string) {
  // Only the locally configured tunnel origin can supply a link, never a peer frame.
  const url = hubOrigin ? new URL('/databases?nodeId=' + nodeId, hubOrigin).href : undefined;
  const session: Session = { nodeId, url, updated: 0 };
  runtime.databaseHubInventory = session;
  return {
    receive(frame: unknown) {
      const parsed = inventory.safeParse(frame);
      session.data = parsed.success ? parsed.data : undefined;
      session.updated = Date.now();
    },
    close() {
      if (runtime.databaseHubInventory === session) delete runtime.databaseHubInventory;
    },
  };
}

export function fleetDatabaseView(db: ManagedDatabaseDTO): ManagedDatabaseDTO {
  const active = runtime.databaseHubInventory;
  const session = active?.nodeId === process.env.SERVERMON_DB_NODE_ID ? active : undefined;
  const snapshot = session && Date.now() - session.updated < 30000 ? session.data : undefined;
  const endpoint = snapshot?.endpoints.find((e) => e.id === db.id);
  return {
    ...db,
    managedBy: { name: snapshot?.name ?? 'Fleet hub', available: !!snapshot, url: session?.url },
    endpoint: endpoint ? { ...endpoint, cidrs: [] } : undefined,
  };
}
