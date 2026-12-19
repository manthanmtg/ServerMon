import { z } from 'zod';
import PublicRoute from '@/models/PublicRoute';
import Node from '@/models/Node';
import { resolveDomain } from '../fleet/dns';
import { workspaceHost } from './address';
import type { ServerMonBridgeSnapshot } from '../fleet/servermonBridge';
import type { Config } from './config';

export const fleetInput = z
  .object({
    action: z.literal('publishOrca'),
    server: z.string().max(253),
    confirmed: z.literal(true),
  })
  .strict();
const rule = 'servermon-orca';
const target = { localIp: '127.0.0.1', localPort: 8919, protocol: 'http' as const };
const options = {
  proxyRuleName: rule,
  accessMode: 'servermon_auth' as const,
  tlsEnabled: true,
  websocketEnabled: true,
  compression: false,
  timeoutSeconds: 300,
  maxBodyMb: 1,
};

// Travels over the existing authenticated agent bridge. A generic route
// suggestion must never publish the runtime or bypass the setup approval.
export function offerGateway(snapshot: ServerMonBridgeSnapshot, c: Config) {
  if (!c.guided || c.gateway !== target.localPort) return;
  snapshot.routeCandidates.splice(1, 0, {
    id: 'orca:' + new URL(c.app).hostname,
    kind: 'service',
    module: 'orca',
    name: 'Orca gateway',
    status: 'running',
    target,
    route: { ...options, eligible: false },
    securityNotes: [],
  });
  snapshot.routeCandidates.length = Math.min(100, snapshot.routeCandidates.length);
}
export class RouteIssue extends Error {
  constructor(
    message: string,
    readonly waiting = false
  ) {
    super(message);
  }
}
export async function orcaRoutePlan(server: string, suffix?: string) {
  const domain = workspaceHost(server);
  if (!suffix || !domain || !server.endsWith('-servermon.' + suffix))
    throw new RouteIssue(
      'Open this setup request on the Fleet hub that manages this ServerMon address.'
    );
  const parent = await PublicRoute.findOne({
    domain: server,
    enabled: true,
    path: '/',
    tlsEnabled: true,
  });
  if (!parent || parent.target.localIp !== '127.0.0.1' || parent.target.protocol !== 'http')
    throw new RouteIssue('Fleet could not find an active ServerMon route for this address.');
  const node = await Node.findById(parent.nodeId);
  if (
    !node ||
    node.slug + '-servermon.' + suffix !== server ||
    node.capabilities?.publishRoutes === false
  )
    throw new RouteIssue('The existing Fleet route must match the node and allow publishing.');
  const bridge = node.servermonBridge;
  if (
    !bridge?.app.running ||
    bridge.app.port !== parent.target.localPort ||
    !(Math.abs(Date.now() - Date.parse(bridge.collectedAt)) < 180000) ||
    !bridge.routeCandidates.some(
      (x) =>
        x.id === 'orca:' + server &&
        x.module === 'orca' &&
        x.kind === 'service' &&
        x.status === 'running' &&
        x.target.localPort === target.localPort &&
        x.target.protocol === 'http' &&
        x.target.localIp === '127.0.0.1'
    )
  )
    throw new RouteIssue(
      'Waiting for the node to report its authenticated Orca gateway. Check the Fleet agent and retry after its next heartbeat.',
      true
    );
  const slug = node.slug + '-orca';
  const existing = await PublicRoute.findOne({ $or: [{ slug }, { domain }] });
  if (
    existing &&
    !(
      existing.domain === domain &&
      existing.slug === slug &&
      existing.templateId === rule &&
      existing.proxyRuleName === rule &&
      existing.enabled &&
      existing.path === '/' &&
      existing.tlsEnabled &&
      existing.tlsProvider === 'letsencrypt' &&
      existing.websocketEnabled &&
      Object.keys(
        existing.headers instanceof Map
          ? Object.fromEntries(existing.headers)
          : (existing.headers ?? {})
      ).length === 0 &&
      existing.accessMode === options.accessMode &&
      String(existing.nodeId) === String(node._id) &&
      existing.target.localPort === target.localPort &&
      existing.target.localIp === target.localIp &&
      existing.target.protocol === 'http'
    )
  )
    throw new RouteIssue('This address is already in use. Review its existing Fleet route.');
  if (
    node.proxyRules.some((p) =>
      p.name === rule
        ? p.type !== 'http' ||
          !p.enabled ||
          p.subdomain !== slug ||
          p.localPort !== target.localPort ||
          p.localIp !== target.localIp ||
          p.customDomains.length > 0
        : p.subdomain === slug || p.customDomains.includes(domain)
    )
  )
    throw new RouteIssue('A conflicting Fleet proxy already exists. No changes were made.');
  const [source, destination] = await Promise.all([resolveDomain(server), resolveDomain(domain)]);
  if (!destination.ips.length || !destination.ips.every((ip) => source.ips.includes(ip)))
    throw new RouteIssue(
      'DNS must point ' +
        domain +
        ' at the same Fleet hub as ' +
        server +
        '. Check the wildcard or add the record and retry.'
    );
  return {
    node,
    existing,
    input: {
      ...options,
      name: node.slug + ' Orca',
      slug,
      domain,
      nodeId: String(node._id),
      target,
      templateId: rule,
      tlsProvider: 'letsencrypt' as const,
    },
  };
}
