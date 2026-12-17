import type { ServerMonBridgeSnapshot } from './servermonBridge';

// Match every address and protocol. Host aliases can resolve back to the same private socket.
export function databasePortConflict(
  bridge: ServerMonBridgeSnapshot | undefined,
  rules: readonly { localPort: number; enabled?: boolean }[]
) {
  const inventory = bridge?.modules.databases;
  if (!inventory) return false;
  const reserved = new Set(inventory.reservedPorts);
  return rules.some(
    (rule) => rule.enabled !== false && (inventory.portsTruncated || reserved.has(rule.localPort))
  );
}

export const databaseConflictMessage =
  'Managed database ports are reserved. Check the node inventory and publish through Databases.';
