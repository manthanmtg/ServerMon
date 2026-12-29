import { databasePortConflict, databaseConflictMessage } from '@/lib/fleet/databasePortGuard';
import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { fleetInput, orcaRoutePlan, RouteIssue } from '@/lib/orca/fleet';
import { authorize } from '@/lib/orca/access';
import { createLogger } from '@/lib/logger';
import connectDB from '@/lib/db';
import PublicRoute, { PublicRouteZodSchema } from '@/models/PublicRoute';
import ConfigRevision from '@/models/ConfigRevision';
import FleetLogEvent from '@/models/FleetLogEvent';
import FrpServerState from '@/models/FrpServerState';
import Node from '@/models/Node';
import ResourcePolicy from '@/models/ResourcePolicy';
import { normalizeNginxHeaders, renderServerBlock } from '@/lib/fleet/nginx';
import { renderFrpcToml } from '@/lib/fleet/toml';
import { saveRevision } from '@/lib/fleet/revisions';
import { recordAudit } from '@/lib/fleet/audit';
import { resolveDomain } from '@/lib/fleet/dns';
import { getSession } from '@/lib/session';
import { escapeRegExp, parsePagination } from '@/lib/utils';
import { enforceRbac } from '@/lib/fleet/rbac';
import { enforceResourceGuard } from '@/lib/fleet/resourceGuardMiddleware';
import { getOrCreateHubAuthToken } from '@/lib/fleet/hubAuth';
import {
  type PublicRouteProxyRule,
  upsertPublicRouteProxyRule,
} from '@/lib/fleet/publicRouteProxy';
import {
  ensureLetsEncryptCertificate,
  probePublicRoute,
  shouldUseLetsEncrypt,
} from '@/lib/fleet/publicRouteLifecycle';
import { normalizeHostname, validatePublicRouteDomain } from '@/lib/fleet/domain';

export const dynamic = 'force-dynamic';

const log = createLogger('api:fleet:routes');

interface SessionUser {
  user: { id?: string; username: string; role: string };
}

const CreateZ = PublicRouteZodSchema.omit({
  status: true,
  dnsStatus: true,
  tlsStatus: true,
  healthStatus: true,
});

function resolveServerAddr(publicUrl: string | undefined, fallback: string | undefined): string {
  if (!publicUrl) return fallback ?? 'localhost';
  try {
    return new URL(publicUrl).hostname;
  } catch {
    return publicUrl;
  }
}

export async function GET(req: NextRequest) {
  try {
    const session = (await getSession()) as SessionUser | null;
    const rbacResp = enforceRbac(session?.user, 'can_view_fleet');
    if (rbacResp) return rbacResp;
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();

    const { searchParams } = new URL(req.url);
    const rawSearch = (searchParams.get('search') || '').trim().slice(0, 200);
    const domain = searchParams.get('domain') || '';
    const nodeId = searchParams.get('nodeId') || '';
    const status = searchParams.get('status') || '';
    const { limit, offset } = parsePagination(searchParams, {
      defaultLimit: 100,
      maxLimit: 200,
    });

    const filter: Record<string, unknown> = {};
    if (rawSearch) {
      const safeSearch = escapeRegExp(rawSearch);
      filter.$or = [
        { name: { $regex: safeSearch, $options: 'i' } },
        { slug: { $regex: safeSearch, $options: 'i' } },
        { domain: { $regex: safeSearch, $options: 'i' } },
      ];
    }
    if (domain) filter.domain = domain;
    if (nodeId) filter.nodeId = nodeId;
    if (status) filter.status = status;

    const [routes, total] = await Promise.all([
      PublicRoute.find(filter).sort({ updatedAt: -1 }).skip(offset).limit(limit).lean(),
      PublicRoute.countDocuments(filter),
    ]);

    return NextResponse.json({ routes, total });
  } catch (error) {
    log.error('Failed to fetch routes', error);
    return NextResponse.json({ error: 'Failed to fetch routes' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = (await getSession()) as SessionUser | null;
    const rbacResp = enforceRbac(session?.user, 'can_mutate_routes');
    if (rbacResp) return rbacResp;
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();

    const body = await req.json();
    const orca = body?.action === 'publishOrca';
    if (
      orca &&
      (process.env.SERVERMON_ORCA_DISABLED === '1' ||
        !session.user.id ||
        req.headers.get('origin') !== 'https://' + req.headers.get('host') ||
        !req.headers.get('content-type')?.startsWith('application/json') ||
        !(await authorize({ owner: session.user.id }, session)))
    )
      return NextResponse.json(
        { error: 'A current Fleet administrator login is required.' },
        { status: 403 }
      );
    const frpServer = await FrpServerState.findOne({ key: 'global' }).lean();
    const plan = orca
      ? await orcaRoutePlan(fleetInput.parse(body).server, frpServer?.subdomainHost)
      : undefined;
    const parsed = CreateZ.parse(plan?.input ?? body);
    const domainError = validatePublicRouteDomain(parsed.domain, {
      hubDomain: process.env.DOMAIN,
      subdomainHost: frpServer?.subdomainHost,
    });
    if (domainError) {
      return NextResponse.json({ error: domainError }, { status: 400 });
    }
    const routeDomain = normalizeHostname(parsed.domain);

    // Uniqueness checks
    if (!plan?.existing) {
      const slugExists = await PublicRoute.findOne({ slug: parsed.slug });
      if (slugExists) {
        return NextResponse.json(
          { error: `Slug "${parsed.slug}" is already taken` },
          { status: 409 }
        );
      }

      const domainExists = await PublicRoute.findOne({ domain: routeDomain });
      if (domainExists) {
        return NextResponse.json(
          { error: `Domain "${parsed.domain}" is already configured` },
          { status: 409 }
        );
      }

      const guard = await enforceResourceGuard({
        key: 'maxPublicRoutes',
        scope: 'global',
        currentCounter: () => PublicRoute.countDocuments(),
        ResourcePolicy,
        FleetLogEvent,
        actorUserId: session.user.username,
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
    // Ensure a matching proxy rule exists on the target Node. Auto-insert if
    // absent so the user can expose a service without first provisioning
    // an FRP proxy rule manually.
    const node = plan?.node ?? (await Node.findById(parsed.nodeId));
    if (!node) {
      return NextResponse.json({ error: 'Node not found' }, { status: 400 });
    }

    if (parsed.enabled !== false && databasePortConflict(node.servermonBridge, [parsed.target])) {
      return NextResponse.json({ error: databaseConflictMessage }, { status: 409 });
    }
    let autoInsertedProxy = false;
    let frpcRevisionId: string | null = null;
    const existingProxyRule = Array.isArray(node.proxyRules)
      ? node.proxyRules.find((p) => p.name === parsed.proxyRuleName)
      : undefined;
    const proxyRules = node.proxyRules as PublicRouteProxyRule[];
    const routeConfig = { ...parsed, domain: routeDomain };
    const proxyChanged = upsertPublicRouteProxyRule(
      proxyRules,
      routeConfig,
      frpServer?.subdomainHost
    );
    if (proxyChanged || orca) {
      if (proxyChanged) await node.save();

      const authToken = await getOrCreateHubAuthToken();
      const serverAddr = resolveServerAddr(
        process.env.FLEET_HUB_PUBLIC_URL,
        frpServer?.subdomainHost
      );
      const serverPort = frpServer?.bindPort ?? 7000;
      const frpcRendered = renderFrpcToml({
        serverAddr,
        serverPort,
        authToken,
        node: {
          slug: node.slug,
          frpcConfig: node.frpcConfig,
          proxyRules: node.proxyRules,
          capabilities: node.capabilities,
        },
      });
      const frpcRevision = await saveRevision(ConfigRevision, {
        kind: 'frpc',
        targetId: String(node._id),
        structured: {
          slug: node.slug,
          frpcConfig: node.frpcConfig,
          proxyRules: node.proxyRules,
        },
        rendered: frpcRendered,
        createdBy: session.user.username,
      });
      frpcRevisionId = frpcRevision.id;
      autoInsertedProxy = !existingProxyRule;
    }

    // DNS resolution
    let dnsStatus: 'ok' | 'missing' = 'missing';
    try {
      const { ips } = await resolveDomain(routeDomain);
      dnsStatus = ips.length > 0 ? 'ok' : 'missing';
    } catch {
      dnsStatus = 'missing';
    }

    const frpsVhostPort = frpServer?.vhostHttpPort ?? 8080;

    const created =
      plan?.existing ??
      (await PublicRoute.create({
        ...parsed,
        domain: routeDomain,
        status: 'pending_dns',
        dnsStatus,
        tlsStatus: 'unknown',
        healthStatus: 'unknown',
        createdBy: session.user.username,
      }));

    const routeId = String(created._id);

    const rendered = renderServerBlock(
      {
        domain: created.domain,
        path: created.path,
        tlsEnabled: created.tlsEnabled,
        http2Enabled: created.http2Enabled,
        websocketEnabled: created.websocketEnabled,
        maxBodyMb: created.maxBodyMb,
        timeoutSeconds: created.timeoutSeconds,
        compression: created.compression,
        accessMode: created.accessMode,
        headers: normalizeNginxHeaders(created.headers),
        slug: created.slug,
      },
      { frpsVhostPort }
    );

    const revision = await saveRevision(ConfigRevision, {
      kind: 'nginx',
      targetId: routeId,
      structured: created.toObject(),
      rendered,
      createdBy: session.user.username,
    });

    created.nginxConfigRevisionId = revision.id;
    if (frpcRevisionId) created.frpConfigRevisionId = frpcRevisionId;
    await created.save();

    await recordAudit(FleetLogEvent, {
      action: 'route.create',
      actorUserId: session.user.username,
      routeId,
      service: 'nginx',
    });

    if (orca || process.env.FLEET_AUTO_APPLY_REVISIONS === 'true') {
      const { getFrpOrchestrator, getNginxOrchestrator } =
        await import('@/lib/fleet/orchestrators');
      const { applyRevision } = await import('@/lib/fleet/applyEngine');
      const frp = getFrpOrchestrator();
      const nginx = getNginxOrchestrator();
      const deps = {
        frp,
        nginx,
        ConfigRevision,
        FrpServerState,
        PublicRoute,
        Node,
      };

      if (frpcRevisionId) {
        await applyRevision(frpcRevisionId, deps, 'sync-current').catch((err) => {
          if (orca)
            throw new RouteIssue(
              'Fleet could not synchronize the proxy. Retry to reconcile the saved route.'
            );
          log.warn('frpc applyRevision failed post-save', err);
        });
      }

      let canApplyNginx = true;
      if (shouldUseLetsEncrypt(created)) {
        const bootstrap = renderServerBlock(
          {
            domain: created.domain,
            path: created.path,
            tlsEnabled: false,
            http2Enabled: created.http2Enabled,
            websocketEnabled: created.websocketEnabled,
            maxBodyMb: created.maxBodyMb,
            timeoutSeconds: created.timeoutSeconds,
            compression: created.compression,
            accessMode: created.accessMode,
            headers: normalizeNginxHeaders(created.headers),
            slug: created.slug,
          },
          { frpsVhostPort }
        );
        const cert = await ensureLetsEncryptCertificate(created, {
          nginx,
          bootstrapSnippet: bootstrap,
          email: process.env.FLEET_ACME_EMAIL,
        });
        created.tlsStatus = cert.tlsStatus;
        if (!cert.ok) {
          canApplyNginx = false;
          created.status = 'cert_failed';
          created.healthStatus = 'down';
          created.lastError = cert.error;
          created.lastCheckedAt = new Date();
          await created.save();
        }
      }

      if (canApplyNginx) {
        await applyRevision(revision.id, deps)
          .then((result) => {
            if (orca && !result.reloaded) throw new RouteIssue('The HTTPS proxy did not reload.');
          })
          .catch(async (err) => {
            log.warn('nginx applyRevision failed post-save', err);
            created.status = 'nginx_reload_failed';
            created.healthStatus = 'down';
            created.lastError = err instanceof Error ? err.message : String(err);
            created.lastCheckedAt = new Date();
            await created.save();
            canApplyNginx = false;
          });
      }

      if (canApplyNginx) {
        const runtime = await probePublicRoute(created).catch((err) => ({
          status: 'degraded' as const,
          dnsStatus: created.dnsStatus ?? 'unknown',
          tlsStatus: created.tlsEnabled ? 'unknown' : ('unknown' as const),
          healthStatus: 'unknown' as const,
          lastCheckedAt: new Date(),
          lastError: err instanceof Error ? err.message : String(err),
        }));
        created.status = runtime.status;
        created.dnsStatus = runtime.dnsStatus;
        created.tlsStatus = runtime.tlsStatus;
        created.healthStatus = runtime.healthStatus;
        created.lastCheckedAt = runtime.lastCheckedAt;
        created.lastError = runtime.lastError;
        await created.save();
      }
    }

    if (orca) {
      if (['cert_failed', 'nginx_reload_failed'].includes(created.status))
        throw new RouteIssue(
          'Fleet could not activate HTTPS. Check DNS, certificate issuance and Nginx, then retry.'
        );
      return NextResponse.json({ domain: created.domain }, { status: 201 });
    }
    return NextResponse.json({ route: created.toObject(), autoInsertedProxy }, { status: 201 });
  } catch (error) {
    if (error instanceof RouteIssue)
      return NextResponse.json({ error: error.message, waiting: error.waiting }, { status: 409 });
    if (error instanceof ZodError) {
      return NextResponse.json({ error: 'Invalid input', details: error.issues }, { status: 400 });
    }
    log.error('Failed to create route', error);
    return NextResponse.json({ error: 'Failed to create route' }, { status: 500 });
  }
}
