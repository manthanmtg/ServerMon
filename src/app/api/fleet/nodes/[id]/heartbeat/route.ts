import { NextRequest, NextResponse } from 'next/server';
import type { UpdateQuery } from 'mongoose';
import { createLogger } from '@/lib/logger';
import connectDB from '@/lib/db';
import Node, { type INode } from '@/models/Node';
import FleetLogEvent from '@/models/FleetLogEvent';
import { terminalListenerReady } from '@/lib/fleet/resolveAgentEndpoint';
import {
  hashToml,
  TERMINAL_BRIDGE_PROXY_NAME,
  terminalRule,
  terminalBridgeRemotePort,
} from '@/lib/fleet/toml';
import { proxyConfigKey } from '@/lib/fleet/proxyConfig';
import { HeartbeatZodSchema } from '@/lib/fleet/heartbeat';
import { fleetEventBus } from '@/lib/fleet/eventBus';
import { verifyPairingToken } from '@/lib/fleet/pairing';
import { hydrateCommandSecrets } from '@/lib/fleet/commandSecrets';
import { getMetricsSampleRetentionDays, retentionUntilFromDays } from '@/lib/fleet/logRetention';

export const dynamic = 'force-dynamic';

const log = createLogger('api:fleet:nodes:heartbeat');

function extractBearer(req: NextRequest): string | null {
  const auth = req.headers.get('authorization') || req.headers.get('Authorization');
  if (!auth) return null;
  const match = /^Bearer (.+)$/.exec(auth);
  return match ? match[1] : null;
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const token = extractBearer(req);
    if (!token) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    const { id } = await params;

    const node = await Node.findById(id);
    if (!node) {
      log.warn(`Heartbeat rejected: Node ${id} not found`);
      return NextResponse.json({ error: 'Node not found' }, { status: 404 });
    }

    const verified = node.pairingTokenHash
      ? await verifyPairingToken(token, node.pairingTokenHash)
      : false;
    if (!verified) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const raw = await req.json();
    let hb;
    try {
      hb = HeartbeatZodSchema.parse(raw);
    } catch (ve) {
      if (ve instanceof Error) {
        log.error('Invalid heartbeat payload', { error: ve.message, nodeId: id });
      }
      return NextResponse.json({ error: 'Invalid input' }, { status: 400 });
    }

    const now = new Date();
    // Persist any agent-side log entries...
    if (Array.isArray(hb.logs) && hb.logs.length > 0) {
      const docs = hb.logs.map((entry) => ({
        nodeId: id,
        service: 'agent',
        level: entry.level || 'info',
        eventType: entry.eventType,
        message: entry.message,
        metadata: entry.metadata,
        createdAt: entry.timestamp ?? now,
      }));
      await FleetLogEvent.insertMany(docs, { ordered: false }).catch((err) =>
        log.warn('Failed to insert agent logs', err)
      );
    }

    // Older agents post individual log lines here and discard the response.
    // Never deliver commands to these requests or erase a full snapshot.
    if (
      hb.logs?.length &&
      !raw.proxies &&
      !raw.ptyBridge &&
      !raw.capabilities &&
      !Object.keys(hb.metrics).length
    ) {
      return NextResponse.json({ ok: true, commands: [] });
    }
    const previousBootId = node.bootId;
    const previousTunnelStatus = node.tunnelStatus;

    // Use a targeted update instead of node.save() to avoid race conditions
    // with pendingCommands being pushed by other routes (like endpoint-exec).
    const updateData: UpdateQuery<INode> = {
      $set: {
        lastSeen: now,
        bootId: hb.bootId,
        agentVersion: hb.agentVersion,
        hardware: hb.hardware,
        metrics: {
          cpuLoad: hb.metrics.cpuLoad,
          ramUsed: hb.metrics.ramUsed,
          uptime: hb.metrics.uptime,
          capturedAt: now,
        },
        tunnelStatus: hb.tunnel.status,
        capabilities: {
          terminal: hb.capabilities.terminal ?? node.capabilities?.terminal ?? true,
          endpointRuns: hb.capabilities.endpointRuns ?? node.capabilities?.endpointRuns ?? true,
          processes: hb.capabilities.processes ?? node.capabilities?.processes ?? true,
          metrics: hb.capabilities.metrics ?? node.capabilities?.metrics ?? true,
          publishRoutes: hb.capabilities.publishRoutes ?? node.capabilities?.publishRoutes ?? true,
          tcpForward: hb.capabilities.tcpForward ?? node.capabilities?.tcpForward ?? true,
          fileOps: hb.capabilities.fileOps ?? node.capabilities?.fileOps ?? false,
          updates: hb.capabilities.updates ?? node.capabilities?.updates ?? true,
        },
      },
    };

    if (hb.frpcVersion !== undefined) updateData.$set.frpcVersion = hb.frpcVersion;
    if (hb.tunnel.connectedSince) updateData.$set.connectedSince = hb.tunnel.connectedSince;
    if (previousBootId !== hb.bootId) updateData.$set.lastBootAt = hb.bootAt;
    if (hb.hostingReport) updateData.$set.hostingReport = hb.hostingReport;
    else updateData.$unset = { ...updateData.$unset, hostingReport: '' };
    if (hb.servermon) updateData.$set.servermon = hb.servermon;
    if (hb.servermonBridge) updateData.$set.servermonBridge = hb.servermonBridge;
    else if (node.servermonBridge?.modules.databases.reservedPorts?.length) {
      // A failed observation must not lift the last known port restrictions.
      updateData.$set.servermonBridge = {
        ...node.servermonBridge,
        routeCandidates: [],
        lastError: 'Bridge inventory unavailable',
      };
    } else {
      updateData.$unset = { ...(updateData.$unset ?? {}), servermonBridge: '' };
    }

    if (
      hb.tunnel.status === 'connected' &&
      (node.status === 'connecting' || node.status === 'unpaired')
    ) {
      updateData.$set.status = 'online';
    }

    if (hb.ptyBridge) {
      updateData.$set.ptyBridge = {
        port: hb.ptyBridge.port,
        authToken: hb.ptyBridge.authToken,
      };
    }

    // Only update runtime fields. A simultaneous PATCH can add, reorder or
    // remove rules while token verification runs, so never write the old array.
    const arrayFilters: Record<string, unknown>[] = [];
    const rules = node.proxyRules ?? [];
    const current = hb.proxyConfigHash
      ? hb.proxyConfigHash === hashToml(proxyConfigKey(rules))
      : !node.pendingCommands?.some((cmd) => cmd.command === 'reconcile');
    if (current) {
      const reports = new Map(hb.proxies.map((p) => [p.name, p]));
      const reportFor = (name: string) => reports.get(`${node.slug}-${name}`) ?? reports.get(name);
      const bridge = terminalRule(rules);
      const terminalName = bridge?.name ?? TERMINAL_BRIDGE_PROXY_NAME;
      let terminal = reportFor(terminalName);
      if (hb.ptyBridge) {
        const port = bridge?.remotePort ?? terminalBridgeRemotePort(node.slug ?? id);
        // Test on activation, process restart, port changes and recovery only.
        if (
          terminal?.status === 'active' &&
          hb.tunnel.status === 'connected' &&
          (node.terminalProxy?.status !== 'active' ||
            node.terminalProxy?.port !== port ||
            previousBootId !== hb.bootId ||
            previousTunnelStatus !== 'connected')
        ) {
          if (!(await terminalListenerReady(port))) {
            terminal = {
              ...terminal,
              status: 'upstream_unreachable',
              lastError:
                'The hub cannot reach the terminal listener on port ' +
                port +
                '. Retry sync and check the FRP logs.',
            };
          }
        }
        updateData.$set.terminalProxy = terminal
          ? { status: terminal.status, lastError: terminal.lastError, port }
          : {};
      }
      for (const rule of rules) {
        if (!rule.enabled) continue;
        const report = rule.name === terminalName ? terminal : reportFor(rule.name);
        if (!report && !hb.proxyConfigHash) continue;
        const status = report?.status ?? 'disabled';
        if (rule.status === status && rule.lastError === report?.lastError) continue;
        const key = 'rule' + arrayFilters.length;
        arrayFilters.push({
          [`${key}.name`]: rule.name,
          [`${key}.enabled`]: true,
          [`${key}.type`]: rule.type,
          [`${key}.localIp`]: rule.localIp,
          [`${key}.localPort`]: rule.localPort,
          [`${key}.remotePort`]: rule.remotePort ?? null,
          [`${key}.subdomain`]: rule.subdomain ?? null,
          [`${key}.customDomains`]: rule.customDomains ?? [],
        });
        const prefix = `proxyRules.$[${key}]`;
        updateData.$set[prefix + '.status'] = status;
        if (report?.lastError) updateData.$set[prefix + '.lastError'] = report.lastError;
        else updateData.$unset = { ...updateData.$unset, [prefix + '.lastError']: '' };
      }
    }

    // Claim exactly the commands returned by this atomic operation. Concurrent
    // heartbeats cannot consume the same batch or clear commands added later.
    updateData.$set.pendingCommands = [];
    const claimed = await Node.findByIdAndUpdate(id, updateData, {
      returnDocument: 'before',
      ...(arrayFilters.length ? { arrayFilters } : {}),
    }).lean();
    if (!claimed) {
      return NextResponse.json({ error: 'Node lost' }, { status: 404 });
    }

    // Persist a metrics sample for the charts
    await FleetLogEvent.create({
      nodeId: id,
      service: 'agent',
      level: 'info',
      eventType: 'metrics_sample',
      message: `Metrics sample from ${id}`,
      metadata: {
        cpuLoad: hb.metrics.cpuLoad,
        ramUsed: hb.metrics.ramUsed,
        uptime: hb.metrics.uptime,
      },
      retentionUntil: retentionUntilFromDays(getMetricsSampleRetentionDays(), now),
    }).catch((err) => log.warn('Failed to insert metrics sample', err));

    if (previousTunnelStatus === 'disconnected' && hb.tunnel.status === 'connected') {
      await FleetLogEvent.create({
        nodeId: id,
        service: 'agent',
        level: 'info',
        eventType: 'node.reconnected',
        message: 'Agent tunnel reconnected',
      });
    }

    const nowIso = now.toISOString();
    fleetEventBus.emit({
      kind: 'node.heartbeat',
      nodeId: id,
      at: nowIso,
      data: { tunnelStatus: hb.tunnel.status, lastSeen: now.toISOString() },
    });

    if (previousBootId && previousBootId !== hb.bootId) {
      await FleetLogEvent.create({
        nodeId: id,
        service: 'agent',
        level: 'info',
        eventType: 'node.reboot_detected',
        message: 'Agent reported a new boot id',
        metadata: { previousBootId, newBootId: hb.bootId },
      });

      fleetEventBus.emit({
        kind: 'node.reboot',
        nodeId: id,
        at: nowIso,
        data: {
          previousBootId,
          newBootId: hb.bootId,
          bootAt: hb.bootAt,
        },
      });
    }

    if (previousTunnelStatus !== hb.tunnel.status) {
      fleetEventBus.emit({
        kind: 'node.status_change',
        nodeId: id,
        at: nowIso,
        data: { from: previousTunnelStatus, to: hb.tunnel.status },
      });
    }

    const commands = await hydrateCommandSecrets(id, claimed.pendingCommands || []);
    let databaseHosting;
    if (
      claimed.databaseHosting &&
      hb.hostingReport &&
      claimed.pairingTokenHash === node.pairingTokenHash
    ) {
      try {
        const { hostingReply } = await import('@/lib/databases/hosting');
        databaseHosting = await hostingReply(id, claimed, hb.hostingReport);
      } catch {
        log.warn('Database enrollment pending', { nodeId: id });
      }
    }
    return NextResponse.json(
      { ok: true, commands, databaseHosting },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    log.error('Failed to process heartbeat', error);
    return NextResponse.json({ error: 'Failed to process heartbeat' }, { status: 400 });
  }
}
