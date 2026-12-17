// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { fleetDatabaseView, hubInventory, openInventory } from './hubInventory';
import type { ManagedDatabaseDTO } from '@/modules/databases/types';
import type { GatewayEndpoint } from './gateway';

const nodeId = 'a'.repeat(24);
const db = { id: 'b'.repeat(24) } as ManagedDatabaseDTO;
const endpoint: GatewayEndpoint = {
  id: db.id,
  nodeId,
  host: 'orders.example.com',
  port: 15432,
  connections: 1,
  status: 'listening',
  checkedAt: null,
  cidrs: ['192.0.2.0/24'],
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it('shares only this authenticated peer’s routes and leaves out the access policy', () => {
  const snapshot = hubInventory(nodeId, [
    endpoint,
    { ...endpoint, nodeId: 'hub' },
    { ...endpoint, nodeId: 'c'.repeat(24) },
  ]);
  expect(snapshot.endpoints).toEqual([
    {
      id: db.id,
      host: endpoint.host,
      port: 15432,
      status: 'listening',
      connections: 1,
    },
  ]);
});

it('distinguishes a known private database from unavailable, malformed and expired reports', () => {
  vi.stubEnv('SERVERMON_DB_NODE_ID', nodeId);
  vi.useFakeTimers();
  const session = openInventory(nodeId);
  try {
    expect(fleetDatabaseView(db).managedBy?.available).toBe(false);
    session.receive(hubInventory(nodeId, []));
    expect(fleetDatabaseView(db)).toMatchObject({
      managedBy: { available: true },
      endpoint: undefined,
    });
    session.receive({
      ...hubInventory(nodeId, [
        {
          ...endpoint,
          allowAll: true,
          cidrs: [],
          tlsMode: 'letsencrypt',
          tlsExpiresAt: '2027-01-15T00:00:00.000Z',
          renewalFailed: false,
        },
      ]),
      name: 'Ultron',
    });
    expect(fleetDatabaseView(db)).toMatchObject({
      managedBy: { name: 'Ultron' },
      endpoint: {
        port: 15432,
        cidrs: [],
        allowAll: true,
        tlsMode: 'letsencrypt',
        tlsExpiresAt: '2027-01-15T00:00:00.000Z',
        renewalFailed: false,
      },
    });
    vi.advanceTimersByTime(30000);
    expect(fleetDatabaseView(db)).toMatchObject({
      managedBy: { available: false },
      endpoint: undefined,
    });
    session.receive(hubInventory(nodeId, [endpoint]));
    session.receive(hubInventory(nodeId, [{ ...endpoint, port: 99999 }]));
    expect(fleetDatabaseView(db).managedBy?.available).toBe(false);
  } finally {
    session.close();
  }
});

it('invalidates disconnected sessions without clearing a replacement session', () => {
  vi.stubEnv('SERVERMON_DB_NODE_ID', nodeId);
  const previous = openInventory(nodeId);
  const current = openInventory(nodeId);
  current.receive(hubInventory(nodeId, [endpoint]));
  previous.close();
  expect(fleetDatabaseView(db).endpoint?.status).toBe('listening');
  vi.stubEnv('SERVERMON_DB_NODE_ID', 'd'.repeat(24));
  expect(fleetDatabaseView(db).endpoint).toBeUndefined();
  vi.stubEnv('SERVERMON_DB_NODE_ID', nodeId);
  current.close();
  expect(fleetDatabaseView(db).managedBy?.available).toBe(false);
  expect(fleetDatabaseView(db).endpoint).toBeUndefined();
});
