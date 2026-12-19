import { access, constants } from 'node:fs/promises';
import { docker } from '@/lib/databases/runtime';
import { getDatabasesRoot } from '@/lib/databases/templates';
import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { listManagedDatabases } from '@/lib/databases/service';
import {
  buildServerMonBridgeSnapshot,
  resolveServerMonBridgeToken,
  serverMonBridgeTokenMatches,
} from '@/lib/fleet/servermonBridge';

export const dynamic = 'force-dynamic';

const log = createLogger('api:fleet:public:servermon-bridge');
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function parseHostHeader(host: string | null): string {
  if (!host) return '';
  if (host.startsWith('[')) {
    const closing = host.indexOf(']');
    return closing >= 0 ? host.slice(0, closing + 1) : host;
  }
  return host.split(':')[0] ?? '';
}

function isLoopbackRequest(request: NextRequest): boolean {
  const urlHost = request.nextUrl.hostname;
  const headerHost = parseHostHeader(request.headers.get('host'));
  return LOOPBACK_HOSTS.has(urlHost) && LOOPBACK_HOSTS.has(headerHost || urlHost);
}

async function bridgeTokenAllowed(request: NextRequest): Promise<boolean> {
  const expected = await resolveServerMonBridgeToken();
  if (!expected) return process.env.NODE_ENV !== 'production';
  return serverMonBridgeTokenMatches(
    request.headers.get('x-servermon-agent-bridge-token'),
    expected
  );
}

function currentPort(request: NextRequest): number {
  const envPort = Number(process.env.PORT);
  if (Number.isInteger(envPort) && envPort >= 1 && envPort <= 65535) return envPort;
  const urlPort = Number(request.nextUrl.port);
  if (Number.isInteger(urlPort) && urlPort >= 1 && urlPort <= 65535) return urlPort;
  return 8912;
}

// Test access as the application service, independent of the privileged agent.
async function checkHosting() {
  const {
    SERVERMON_DB_MANAGED_CONNECTION: file,
    SERVERMON_DATABASE_KEY: key,
    SERVERMON_DATABASE_BACKUP_KEY: backup,
    SERVERMON_DATABASE_BACKUP_ROOT: root,
  } = process.env;
  if (!file) return;
  if (
    !key ||
    !backup ||
    !root ||
    key.toLowerCase() === backup.toLowerCase() ||
    ![key, backup].every((value) => /^[0-9a-f]{64}$/i.test(value))
  )
    return 'conflict' as const;
  try {
    await access(file, constants.R_OK);
  } catch {
    return;
  }
  try {
    for (const path of [root, getDatabasesRoot()])
      await access(path, constants.W_OK | constants.R_OK | constants.X_OK);
  } catch {
    return 'storage' as const;
  }
  try {
    await docker(['info', '--format', '{{.ServerVersion}}'], 2500);
  } catch {
    return 'docker' as const;
  }
}

export async function GET(request: NextRequest) {
  try {
    if (!isLoopbackRequest(request) || !(await bridgeTokenAllowed(request))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const databases = await listManagedDatabases();
    const snapshot = buildServerMonBridgeSnapshot({
      app: {
        port: currentPort(request),
        ...(process.env.npm_package_version ? { version: process.env.npm_package_version } : {}),
      },
      databases,
    });

    if (process.env.SERVERMON_DB_NODE_ID && !process.env.SERVERMON_DB_MANAGED_CONNECTION)
      snapshot.modules.databases.manualTunnel = true;
    snapshot.modules.databases.hostingError = await checkHosting();
    // Report the gateway only after its fixed loopback listener is active.
    try {
      const { currentConfig } = await import('@/lib/orca/setup');
      const c = await currentConfig();
      if (c?.guided) {
        const { ensureGateway } = await import('@/lib/orca/connection');
        await ensureGateway(c);
        const { offerGateway } = await import('@/lib/orca/fleet');
        offerGateway(snapshot, c);
      }
    } catch {
      log.warn('Orca gateway not advertised');
    }
    return NextResponse.json(snapshot);
  } catch (error) {
    log.error('Failed to build ServerMon bridge capabilities', error);
    return NextResponse.json(
      { error: 'Failed to build ServerMon bridge capabilities' },
      { status: 500 }
    );
  }
}
