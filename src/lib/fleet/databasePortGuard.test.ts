import { describe, expect, it } from 'vitest';
import { databasePortConflict } from './databasePortGuard';
import type { ServerMonBridgeSnapshot } from './servermonBridge';

function snapshot(
  databases: ServerMonBridgeSnapshot['modules']['databases']
): ServerMonBridgeSnapshot {
  return {
    schemaVersion: 1,
    collectedAt: '2026-01-01T00:00:00.000Z',
    app: { running: true, port: 8912 },
    modules: { databases },
    routeCandidates: [],
  };
}

const inventory = { running: true, total: 1, runningCount: 1, reservedPorts: [5432, 5433] };

describe('databasePortConflict', () => {
  it('allows rules when no bridge inventory is available', () => {
    expect(databasePortConflict(undefined, [{ localPort: 5432 }])).toBe(false);
  });

  it('rejects a rule targeting a reserved port', () => {
    expect(databasePortConflict(snapshot(inventory), [{ localPort: 5432 }])).toBe(true);
  });

  it('allows a rule targeting an unreserved port', () => {
    expect(databasePortConflict(snapshot(inventory), [{ localPort: 8080 }])).toBe(false);
  });

  it('ignores disabled rules but checks other enabled rules', () => {
    expect(databasePortConflict(snapshot(inventory), [{ localPort: 5432, enabled: false }])).toBe(
      false
    );
    expect(
      databasePortConflict(snapshot(inventory), [
        { localPort: 5432, enabled: false },
        { localPort: 5433, enabled: true },
      ])
    ).toBe(true);
  });

  it('treats omitted reserved ports as an empty inventory', () => {
    expect(
      databasePortConflict(snapshot({ running: false, total: 0, runningCount: 0 }), [
        { localPort: 5432 },
      ])
    ).toBe(false);
  });

  it('rejects any enabled rule when the port inventory is truncated', () => {
    const bridge = snapshot({ ...inventory, portsTruncated: true });
    expect(databasePortConflict(bridge, [{ localPort: 8080 }])).toBe(true);
    expect(databasePortConflict(bridge, [{ localPort: 8080, enabled: false }])).toBe(false);
    expect(databasePortConflict(bridge, [])).toBe(false);
  });
});
