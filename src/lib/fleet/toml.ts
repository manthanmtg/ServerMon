import crypto from 'node:crypto';
import type { INodeDTO } from '@/models/Node';

export const TERMINAL_BRIDGE_PROXY_NAME = 'terminal-bridge';
export const DEFAULT_PTY_LISTEN_PORT = 8918;
export const TERMINAL_BRIDGE_REMOTE_PORT_BASE = 20000;
export const TERMINAL_BRIDGE_REMOTE_PORT_RANGE = 20000;

export interface FrpsRenderInput {
  bindPort: number;
  vhostHttpPort: number;
  vhostHttpsPort?: number;
  authToken: string;
  subdomainHost: string;
  tlsOnly?: boolean;
}

function escapeStr(v: string): string {
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function renderFrpsToml(i: FrpsRenderInput): string {
  const lines = [
    `bindAddr = "::"`,
    `bindPort = ${i.bindPort}`,
    `vhostHTTPPort = ${i.vhostHttpPort}`,
    `log.level = "info"`,
  ];
  if (i.vhostHttpsPort) {
    lines.push(`vhostHTTPSPort = ${i.vhostHttpsPort}`);
  }
  lines.push(`subDomainHost = ${escapeStr(i.subdomainHost)}`);
  lines.push(`auth.method = "token"`);
  lines.push(`auth.token = ${escapeStr(i.authToken)}`);
  // Enable TLS support on the Hub
  lines.push(`transport.tls.force = false`);
  if (i.tlsOnly) lines.push(`transport.tls.force = true`);
  return lines.join('\n') + '\n';
}

export interface FrpcRenderInput {
  ptyListenPort?: number;
  serverAddr: string;
  serverPort: number;
  authToken: string;
  node: Pick<INodeDTO, 'slug' | 'frpcConfig' | 'proxyRules'> &
    Partial<Pick<INodeDTO, 'capabilities'>>;
}

export function terminalBridgeRemotePort(slug: string): number {
  const safeSlug = slug || 'node';
  const hash = crypto.createHash('sha256').update(safeSlug).digest();
  return (
    TERMINAL_BRIDGE_REMOTE_PORT_BASE + (hash.readUInt32BE(0) % TERMINAL_BRIDGE_REMOTE_PORT_RANGE)
  );
}

export function terminalRule<T extends { name?: string; type?: string }>(rules: readonly T[]) {
  return (
    rules.find((rule) => rule.name === TERMINAL_BRIDGE_PROXY_NAME) ??
    rules.find((rule) => rule.name === 'terminal' && rule.type === 'tcp')
  );
}

// Older agents leave the remote port to FRP when the automatic bridge is
// missing. Give them the hub's effective rules without persisting the bridge.
export function effectiveProxyRules(node: FrpcRenderInput['node'], ptyListenPort?: number) {
  const rules = [...(node.proxyRules || [])];
  const ptyConfig = node.frpcConfig as { ptyListenPort?: number } | undefined;
  if (node.capabilities?.terminal !== false && !terminalRule(rules)) {
    rules.push({
      name: TERMINAL_BRIDGE_PROXY_NAME,
      type: 'tcp',
      localIp: '127.0.0.1',
      localPort: ptyListenPort || ptyConfig?.ptyListenPort || DEFAULT_PTY_LISTEN_PORT,
      remotePort: terminalBridgeRemotePort(node.slug),
      enabled: true,
      status: 'disabled',
      customDomains: [],
    });
  }

  const bridge = terminalRule(rules);
  return rules.map((rule) => {
    if (rule !== bridge) return rule;
    if (node.capabilities?.terminal === false) return { ...rule, enabled: false };
    return rule.remotePort ? rule : { ...rule, remotePort: terminalBridgeRemotePort(node.slug) };
  });
}

export function renderFrpcToml(i: FrpcRenderInput): string {
  const cfg = i.node.frpcConfig ?? {
    protocol: 'tcp',
    tlsEnabled: false,
    tlsVerify: false,
    heartbeatInterval: 30,
    heartbeatTimeout: 90,
    poolCount: 1,
    transportEncryptionEnabled: false,
    compressionEnabled: false,
  };
  const out: string[] = [];
  out.push(`serverAddr = ${escapeStr(i.serverAddr)}`);
  out.push(`serverPort = ${i.serverPort}`);
  out.push(`auth.method = "token"`);
  out.push(`auth.token = ${escapeStr(i.authToken)}`);
  out.push(`transport.protocol = ${escapeStr(cfg.protocol || 'tcp')}`);
  out.push(`transport.tls.enable = ${!!cfg.tlsEnabled}`);
  out.push(`transport.tls.disableCustomTLSFirstByte = ${!cfg.tlsVerify}`);
  out.push(`transport.heartbeatInterval = ${cfg.heartbeatInterval || 30}`);
  out.push(`transport.heartbeatTimeout = ${cfg.heartbeatTimeout || 90}`);
  out.push(`transport.poolCount = ${cfg.poolCount || 1}`);

  const rules = effectiveProxyRules(i.node, i.ptyListenPort);
  for (const p of rules) {
    if (!p.enabled) continue;
    out.push('');
    out.push('[[proxies]]');
    out.push(`name = ${escapeStr(`${i.node.slug}-${p.name}`)}`);
    out.push(`type = ${escapeStr(p.type)}`);
    out.push(`localIP = ${escapeStr(p.localIp)}`);
    out.push(`localPort = ${p.localPort}`);
    if (p.remotePort) out.push(`remotePort = ${p.remotePort}`);
    out.push(`transport.useEncryption = ${!!cfg.transportEncryptionEnabled}`);
    out.push(`transport.useCompression = ${!!cfg.compressionEnabled}`);

    if (p.type === 'http' || p.type === 'https') {
      if (p.subdomain) out.push(`subdomain = ${escapeStr(p.subdomain)}`);
      if (p.customDomains.length)
        out.push(`customDomains = [${p.customDomains.map(escapeStr).join(', ')}]`);
    }
  }
  return out.join('\n') + '\n';
}

export function hashToml(rendered: string): string {
  return crypto.createHash('sha256').update(rendered).digest('hex');
}
