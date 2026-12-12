/**
 * Lazy singleton accessors for FrpOrchestrator and NginxOrchestrator.
 *
 * At runtime these are constructed from environment variables on first use.
 * If construction fails, a failing fallback orchestrator is returned so
 * revision/reconcile calls surface errors explicitly instead of silently
 * succeeding as a no-op. Tests may override the instances via `__setOrchestrators__`.
 */
import { createLogger } from '@/lib/logger';
import FrpServerState from '@/models/FrpServerState';
import NginxState from '@/models/NginxState';
import FleetLogEvent from '@/models/FleetLogEvent';
import { FrpOrchestrator, type FrpOrchestratorDeps } from './frpOrchestrator';
import { NginxOrchestrator, type NginxOrchestratorDeps } from './nginxOrchestrator';

const log = createLogger('fleet:orchestrators');

type FrpPublicInterface = Pick<FrpOrchestrator, 'applyRevision' | 'reconcileOnce'>;
type NginxPublicInterface = Pick<
  NginxOrchestrator,
  'writeSnippet' | 'removeSnippet' | 'applyAndReload'
>;

let frpOrch: FrpPublicInterface | null = null;
let nginxOrch: NginxPublicInterface | null = null;

function buildFrp(): FrpOrchestrator {
  const cacheDir = process.env.FLEET_BINARY_CACHE_DIR || '/var/lib/servermon/frp-cache';
  const configDir = process.env.FLEET_FRPS_CONFIG_DIR || '/etc/servermon/frp';
  const version = process.env.FLEET_FRP_VERSION;

  const deps = {
    FrpServerState,
    FleetLogEvent,
    binaryCacheDir: cacheDir,
    configDir,
    binaryVersion: version,
  } satisfies FrpOrchestratorDeps;

  return new FrpOrchestrator(deps);
}

function buildNginx(): NginxOrchestrator {
  const deps = {
    NginxState,
    FleetLogEvent,
  } satisfies NginxOrchestratorDeps;

  return new NginxOrchestrator(deps);
}

function makeUnavailableFrp(): FrpPublicInterface {
  return {
    applyRevision: async () => {
      throw new Error('frp orchestrator unavailable');
    },
    reconcileOnce: async () => {
      throw new Error('frp orchestrator unavailable');
    },
  };
}

export function getFrpOrchestrator(): FrpPublicInterface {
  if (!frpOrch) {
    try {
      frpOrch = buildFrp();
    } catch (err) {
      log.error('Failed to build FRP orchestrator', err);
      frpOrch = makeUnavailableFrp();
    }
  }
  return frpOrch;
}

export function getNginxOrchestrator(): NginxPublicInterface {
  if (!nginxOrch) {
    try {
      nginxOrch = buildNginx();
    } catch (err) {
      log.error('Failed to build Nginx orchestrator', err);
      nginxOrch = {
        writeSnippet: async () => {
          throw new Error('nginx orchestrator unavailable');
        },
        removeSnippet: async () => {
          throw new Error('nginx orchestrator unavailable');
        },
        applyAndReload: async () => ({ ok: false, stderr: 'nginx orchestrator unavailable' }),
      };
    }
  }
  return nginxOrch;
}

/**
 * Test-only hook to inject orchestrator singletons. Pass `null` to reset.
 */
export function __setOrchestrators__(
  f: FrpPublicInterface | null,
  n: NginxPublicInterface | null
): void {
  frpOrch = f;
  nginxOrch = n;
}
