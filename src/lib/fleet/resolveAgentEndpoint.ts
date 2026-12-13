import { createConnection } from 'node:net';
import { terminalRule, terminalBridgeRemotePort } from './toml';

export interface ResolveAgentEndpointDeps {
  Node: ResolveAgentEndpointNodeLookup;
}

export interface ResolvedAgentEndpoint {
  host: string;
  port: number;
  authToken: string;
}

interface ResolveAgentEndpointNodeLookup {
  findById(nodeId: string): PromiseLike<ResolveAgentEndpointNodeDoc | null>;
}

interface ResolveAgentEndpointNodeDoc {
  slug?: string;
  capabilities?: { terminal?: boolean };
  ptyBridge?: { port?: number; authToken?: string };
  proxyRules?: Array<{
    name?: string;
    type?: string;
    enabled?: boolean;
    status?: string;
    remotePort?: number;
  }>;
}

/**
 * Resolves the hub-side TCP endpoint for a node's agent PTY bridge. The bridge
 * is exposed through frps on 127.0.0.1:<remotePort>, then authenticated with the
 * per-agent ptyBridge token reported on heartbeat.
 */
export async function resolveAgentEndpoint(
  nodeId: string,
  deps: ResolveAgentEndpointDeps
): Promise<ResolvedAgentEndpoint | null> {
  const node = await deps.Node.findById(nodeId);
  if (!node) return null;
  if (node.capabilities?.terminal === false) return null;
  if (!node.ptyBridge?.authToken) return null;

  const rules = node.proxyRules ?? [];
  const terminalBridge = terminalRule(rules);
  if (terminalBridge?.enabled === false || (terminalBridge && terminalBridge.type !== 'tcp'))
    return null;
  return {
    host: '127.0.0.1',
    port: terminalBridge?.remotePort ?? terminalBridgeRemotePort(node.slug ?? nodeId),
    authToken: node.ptyBridge.authToken,
  };
}

// Verify the same loopback listener the terminal uses, without sending a
// token or starting a shell. A successful FRP login alone doesn't test it.
export function terminalListenerReady(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const finish = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1000, () => finish(false));
  });
}
