import { databasePortConflict, databaseConflictMessage } from '@/lib/fleet/databasePortGuard';
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { proxyConfigKey } from '@/lib/fleet/proxyConfig';
import { ZodError } from 'zod';
import { createLogger } from '@/lib/logger';
import connectDB from '@/lib/db';
import Node, { NodeZodSchema } from '@/models/Node';
import FleetLogEvent from '@/models/FleetLogEvent';
import ConfigRevision from '@/models/ConfigRevision';
import FrpServerState from '@/models/FrpServerState';
import PublicRoute from '@/models/PublicRoute';
import ResourcePolicy from '@/models/ResourcePolicy';
import { effectiveProxyRules, renderFrpcToml, hashToml } from '@/lib/fleet/toml';
import { saveRevision } from '@/lib/fleet/revisions';
import { recordAudit } from '@/lib/fleet/audit';
import { deriveNodeStatus } from '@/lib/fleet/status';
import { enforceResourceGuard } from '@/lib/fleet/resourceGuardMiddleware';
import { getSession } from '@/lib/session';
import { enforceRbac } from '@/lib/fleet/rbac';
import { getOrCreateHubAuthToken } from '@/lib/fleet/hubAuth';
import {
  type PublicRouteProxyRule,
  type PublicRouteProxySource,
  upsertPublicRouteProxyRule,
} from '@/lib/fleet/publicRouteProxy';

export const dynamic = 'force-dynamic';

const log = createLogger('api:fleet:nodes:detail');

function extractBearer(req: Request): string | null {
  const auth = req.headers.get('authorization') || req.headers.get('Authorization');
  if (!auth) return null;
  const match = /^Bearer (.+)$/.exec(auth);
  return match ? match[1] : null;
}

const NodePatchZodSchema = NodeZodSchema.pick({
  name: true,
  description: true,
  tags: true,
  frpcConfig: true,
  proxyRules: true,
  capabilities: true,
  autoStartEnabled: true,
  agentVersion: true,
  serviceManager: true,
})
  .extend({
    maintenance: NodeZodSchema.shape.maintenance,
  })
  .partial();

interface SessionUser {
  user: { id?: string; username: string; role: string };
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = (await getSession()) as SessionUser | null;

    await connectDB();
    const node = await Node.findById(id).lean();
    if (!node) {
      return NextResponse.json({ error: 'Node not found' }, { status: 404 });
    }

    // Authenticate: Either browser session (with can_view_fleet) OR Bearer token from agent
    if (session) {
      const rbacResp = enforceRbac(session.user, 'can_view_fleet');
      if (rbacResp) return rbacResp;
    } else {
      const token = extractBearer(req);
      if (!token || !node.pairingTokenHash) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const { verifyPairingToken } = await import('@/lib/fleet/pairing');
      const valid = await verifyPairingToken(token, node.pairingTokenHash);
      if (!valid) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
    }

    const now = new Date();
    const computedStatus = deriveNodeStatus({
      lastSeen: node.lastSeen,
      tunnelStatus: node.tunnelStatus,
      maintenanceEnabled: node.maintenance?.enabled === true,
      disabled: node.status === 'disabled',
      unpaired: !node.pairingVerifiedAt && node.status === 'unpaired',
      lastError: node.lastError ? { occurredAt: node.lastError.occurredAt as Date } : null,
      now,
    });

    // Browsers edit saved rules. New agents request the same list so their
    // heartbeat hash excludes the synthetic bridge, and supply their own PTY port.
    const legacyAgent = !session && req.headers.get('x-servermon-proxy-config') !== 'saved';
    return NextResponse.json({
      node: {
        ...node,
        _id: String(node._id),
        ...(legacyAgent ? { proxyRules: effectiveProxyRules(node, node.ptyBridge?.port) } : {}),
      },
      computedStatus,
    });
  } catch (error) {
    log.error('Failed to fetch node', error);
    return NextResponse.json({ error: 'Failed to fetch node' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = (await getSession()) as SessionUser | null;

    await connectDB();
    const existing = await Node.findById(id);
    if (!existing) {
      return NextResponse.json({ error: 'Node not found' }, { status: 404 });
    }

    // Authenticate: Either browser session (RBAC checked) OR Bearer token from agent
    let actorUsername = 'system';
    if (session) {
      const rbacResp = enforceRbac(session.user, 'can_mutate_node_config');
      if (rbacResp) return rbacResp;
      actorUsername = session.user.username;
    } else {
      const token = extractBearer(req);
      if (!token || !existing.pairingTokenHash) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const { verifyPairingToken } = await import('@/lib/fleet/pairing');
      const valid = await verifyPairingToken(token, existing.pairingTokenHash);
      if (!valid) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      actorUsername = `agent:${id}`;
    }

    const body = await req.json();
    // Zod 4 applies creation defaults even inside partial(). Omitted PATCH
    // fields must never erase an existing rule list or reset transport settings.
    const updates = NodePatchZodSchema.parse(body);
    for (const key of Object.keys(updates) as (keyof typeof updates)[]) {
      if (!Object.hasOwn(body, key)) delete updates[key];
    }
    const applyProxies = !!session && body.applyProxyRules === true && !!updates.proxyRules;
    const retry = !!session && body.retryProxySync === true;
    if (applyProxies || retry) {
      const denied = enforceRbac(session.user, 'can_apply_revision');
      if (denied) return denied;
    }

    const command = { id: randomUUID(), command: 'reconcile', issuedAt: new Date() };
    if (retry) {
      const result = await Node.updateOne(
        { _id: id, 'pendingCommands.command': { $ne: 'reconcile' } },
        { $push: { pendingCommands: command } }
      );
      if (result.modifiedCount)
        await recordAudit(FleetLogEvent, {
          action: 'node.update',
          actorUserId: actorUsername,
          nodeId: id,
          metadata: { command: 'reconcile' },
        });
      return NextResponse.json({ queued: true });
    }

    if (Array.isArray(updates.proxyRules)) {
      if (new Set(updates.proxyRules.map((rule) => rule.name)).size !== updates.proxyRules.length) {
        return NextResponse.json({ error: 'Each proxy needs a unique name.' }, { status: 400 });
      }
      if (
        body.previousProxyConfig !== undefined &&
        body.previousProxyConfig !== proxyConfigKey(existing.proxyRules ?? [])
      ) {
        return NextResponse.json(
          { error: 'Proxy rules changed elsewhere. Reload before saving.' },
          { status: 409 }
        );
      }
      const prevLen = Array.isArray(existing.proxyRules) ? existing.proxyRules.length : 0;
      const nextLen = updates.proxyRules.length;
      if (nextLen > prevLen) {
        const guard = await enforceResourceGuard({
          key: 'maxProxiesPerNode',
          scope: 'node',
          scopeId: id,
          currentCounter: async () => nextLen,
          ResourcePolicy,
          FleetLogEvent,
          actorUserId: actorUsername,
        });
        if (!guard.allowed) {
          return NextResponse.json(
            {
              error: 'Resource limit exceeded',
              limit: guard.limit,
              current: guard.current,
              message: guard.message,
            },
            { status: 429 }
          );
        }
      }
    }

    const frpServer = await FrpServerState.findOne({ key: 'global' }).lean();

    if (Array.isArray(updates.proxyRules)) {
      const previousProxyNames = new Set(
        (Array.isArray(existing.proxyRules) ? existing.proxyRules : [])
          .map((rule) => rule.name)
          .filter((name): name is string => Boolean(name))
      );
      const nextProxyNames = new Set(
        updates.proxyRules.map((rule) => rule.name).filter((name): name is string => Boolean(name))
      );
      const removedProxyNames = [...previousProxyNames].filter((name) => !nextProxyNames.has(name));
      const publicRoutes = await PublicRoute.find({
        nodeId: id,
        enabled: true,
        target: { $exists: true },
      }).lean<PublicRouteProxySource[]>();
      const proxyRules = updates.proxyRules as PublicRouteProxyRule[];
      for (const route of publicRoutes) {
        if (removedProxyNames.includes(route.proxyRuleName)) continue;
        if (
          upsertPublicRouteProxyRule(proxyRules, route, frpServer?.subdomainHost) &&
          applyProxies &&
          nextProxyNames.has(route.proxyRuleName)
        ) {
          return NextResponse.json(
            {
              error: `Edit ${route.proxyRuleName} under Public Routes. Its route controls this proxy.`,
            },
            { status: 409 }
          );
        }
      }
      if (databasePortConflict(existing.servermonBridge, updates.proxyRules)) {
        return NextResponse.json({ error: databaseConflictMessage }, { status: 409 });
      }
      for (const rule of updates.proxyRules) {
        const previous = existing.proxyRules?.find((p) => p.name === rule.name);
        const same = previous && proxyConfigKey([previous]) === proxyConfigKey([rule]);
        rule.status = previous && same && rule.enabled ? previous.status : 'disabled';
        rule.lastError = previous && same && rule.enabled ? previous.lastError : undefined;
      }
      if (removedProxyNames.length > 0) {
        await PublicRoute.updateMany(
          {
            nodeId: id,
            proxyRuleName: { $in: removedProxyNames },
            enabled: true,
          },
          {
            $set: {
              enabled: false,
              status: 'disabled',
              updatedBy: actorUsername,
            },
          }
        );
      }
    }

    const updated = await Node.findByIdAndUpdate(
      id,
      {
        ...updates,
        updatedBy: actorUsername,
        ...(applyProxies
          ? {
              $push: {
                pendingCommands: command,
              },
            }
          : {}),
      },
      { new: true }
    );
    if (!updated) {
      return NextResponse.json({ error: 'Node not found' }, { status: 404 });
    }

    const authToken = await getOrCreateHubAuthToken();
    const publicUrl = process.env.FLEET_HUB_PUBLIC_URL;
    let serverAddr = frpServer?.subdomainHost ?? 'localhost';
    if (publicUrl) {
      try {
        serverAddr = new URL(publicUrl).hostname;
      } catch {
        serverAddr = publicUrl;
      }
    }
    const serverPort = frpServer?.bindPort ?? 7000;

    const rendered = renderFrpcToml({
      serverAddr,
      serverPort,
      authToken,
      node: {
        slug: updated.slug,
        frpcConfig: updated.frpcConfig,
        proxyRules: updated.proxyRules,
        capabilities: updated.capabilities,
      },
    });

    const revision = await saveRevision(ConfigRevision, {
      kind: 'frpc',
      targetId: id,
      structured: updated.toObject(),
      rendered,
      createdBy: actorUsername,
    });

    updated.generatedToml = {
      hash: hashToml(rendered),
      renderedAt: new Date(),
      version: revision.version,
    };
    await updated.save();

    await recordAudit(FleetLogEvent, {
      action: 'node.update',
      actorUserId: actorUsername,
      nodeId: id,
    });

    if (!applyProxies && process.env.FLEET_AUTO_APPLY_REVISIONS === 'true') {
      const { getFrpOrchestrator, getNginxOrchestrator } =
        await import('@/lib/fleet/orchestrators');
      const { applyRevision } = await import('@/lib/fleet/applyEngine');
      applyRevision(
        revision.id,
        {
          frp: getFrpOrchestrator(),
          nginx: getNginxOrchestrator(),
          ConfigRevision,
          FrpServerState,
          PublicRoute,
          Node,
        },
        'sync-current'
      ).catch((err) => log.warn('applyRevision failed post-save', err));
    }

    return NextResponse.json({ node: updated.toObject() });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json({ error: 'Invalid input', details: error.issues }, { status: 400 });
    }
    log.error('Failed to update node', error);
    return NextResponse.json({ error: 'Failed to update node' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = (await getSession()) as SessionUser | null;
    const rbacResp = enforceRbac(session?.user, 'can_mutate_node_config');
    if (rbacResp) return rbacResp;
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    const { id } = await params;

    const node = await Node.findById(id);
    if (!node) {
      return NextResponse.json({ error: 'Node not found' }, { status: 404 });
    }

    node.status = 'disabled';
    if (Array.isArray(node.proxyRules)) {
      for (const p of node.proxyRules) {
        p.enabled = false;
        p.status = 'disabled';
      }
    }
    await node.save();

    await recordAudit(FleetLogEvent, {
      action: 'node.delete',
      actorUserId: session.user.username,
      nodeId: id,
    });

    await Node.findByIdAndDelete(id);

    return NextResponse.json({ deleted: true });
  } catch (error) {
    log.error('Failed to delete node', error);
    return NextResponse.json({ error: 'Failed to delete node' }, { status: 500 });
  }
}
