import { DatabaseHostingAgent } from './databaseHostingAgent';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import * as si from 'systeminformation';
import { spawn as realSpawn } from 'node:child_process';
import { ensureBinary } from './binary';
import { startFrpc, type FrpHandle } from './frpProcess';
import { proxyConfigKey } from './proxyConfig';
import { hashToml, renderFrpcToml } from './toml';
import { AgentPtyBridge } from './agentPtyBridge';
import { executeScript, type ScriptExecutionConfig } from '../endpoints/script-executor';
import type { ExecutionInput } from '../endpoints/types';
import { collectServerMonStatus, type ServerMonStatus } from './servermonStatus';
import {
  collectServerMonBridgeCapabilities,
  type ServerMonBridgeSnapshot,
} from './servermonBridge';
import {
  buildInstallServerMonCommand,
  buildUpdateServerMonCommand,
  redactServerMonInstallText,
} from './servermonAgentCommands';
import { buildAgentUpdateShell, parseAgentUpdateShellOptions } from './agentUpdateCommand';

export interface AgentClientLogEntry {
  level: string;
  eventType: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface AgentClientOpts {
  hubUrl: string;
  pairingToken: string;
  nodeId: string;
  binaryCacheDir?: string;
  configDir?: string;
  ptyListenPort?: number;
  heartbeatIntervalMs?: number;
  hubRequestTimeoutMs?: number;
  binaryVersion?: string;
  fetchImpl?: typeof fetch;
  spawnImpl?: typeof realSpawn;
  writeFile?: (p: string, data: string) => Promise<void>;
  mkdir?: (p: string, opts?: { recursive: boolean }) => Promise<void>;
  ensureBinaryImpl?: typeof ensureBinary;
  startFrpcImpl?: typeof startFrpc;
  collectServerMonStatusImpl?: typeof collectServerMonStatus;
  collectServerMonBridgeImpl?: typeof collectServerMonBridgeCapabilities;
  ptyBridgeFactory?: (port: number, token: string) => AgentPtyBridge;
  setIntervalImpl?: typeof setInterval;
  clearIntervalImpl?: typeof clearInterval;
  logEntry?: (e: AgentClientLogEntry) => void;
  now?: () => Date;
}

export interface AgentStatus {
  paired: boolean;
  tunnelStatus:
    | 'connected'
    | 'reconnecting'
    | 'disconnected'
    | 'auth_failed'
    | 'config_invalid'
    | 'proxy_conflict'
    | 'unsupported_config';
  frpcPid?: number;
  bridgeRunning: boolean;
  lastHeartbeatAt?: Date;
  lastError?: string;
  bootId: string;
  bootAt: Date;
}

interface PairResponse {
  hub: {
    serverAddr: string;
    serverPort: number;
    authToken: string;
    subdomainHost: string | null;
  };
}

interface NodeConfigResponse {
  slug: string;
  frpcConfig: Parameters<typeof renderFrpcToml>[0]['node']['frpcConfig'];
  proxyRules: Parameters<typeof renderFrpcToml>[0]['node']['proxyRules'];
  capabilities?: Parameters<typeof renderFrpcToml>[0]['node']['capabilities'];
}

interface AgentCommand {
  id: string;
  command: string;
  args?: unknown;
}

interface InstallServerMonCommandArgs {
  mongoUri?: unknown;
  port?: unknown;
  skipMongo?: unknown;
  allowRoot?: unknown;
  installMode?: unknown;
  versionTarget?: unknown;
  releaseBaseUrl?: unknown;
  sourceRef?: unknown;
}

interface EndpointRunArgs {
  endpointId?: string;
  endpointSlug?: string;
  scriptLang: ScriptExecutionConfig['scriptLang'];
  scriptContent: string;
  timeout?: number;
  envVars?: Record<string, string>;
  payload?: unknown;
  method?: string;
}

function unwrapNodeConfig(
  data: NodeConfigResponse | { node?: NodeConfigResponse }
): NodeConfigResponse {
  if ('node' in data && data.node) return data.node;
  return data as NodeConfigResponse;
}

const DEFAULT_BINARY_CACHE_DIR = '.fleet-cache/frp';
const DEFAULT_CONFIG_DIR = '.fleet-cache/agent';
const DEFAULT_PTY_LISTEN_PORT = 8918;
const DEFAULT_SERVERMON_PORT = 8912;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const DEFAULT_HUB_REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_BINARY_VERSION = 'latest';

function isAbortError(err: unknown): boolean {
  return (
    err instanceof DOMException ||
    (err instanceof Error && (err.name === 'AbortError' || err.message === 'AbortError'))
  );
}

function isAgentCommand(cmd: unknown): cmd is AgentCommand {
  if (!cmd || typeof cmd !== 'object') {
    return false;
  }

  const candidate = cmd as Record<string, unknown>;
  return typeof candidate.id === 'string' && typeof candidate.command === 'string';
}

async function safeJson<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function fetchHubWithTimeout(
  fetchImpl: typeof fetch,
  input: Parameters<typeof fetch>[0],
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const timeout = Math.max(1, timeoutMs);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    return await fetchImpl(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (isAbortError(err)) {
      throw new Error(`hub-request-timeout: ${timeout}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export class AgentClient {
  private readonly opts: AgentClientOpts;
  private readonly status_: AgentStatus;
  private frpHandle: FrpHandle | null = null;
  private bridge: AgentPtyBridge | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private bootId: string = crypto.randomUUID();
  private bootAt: Date = new Date();
  private ptyToken: string = '';
  private pairResponse: PairResponse | null = null;
  private nodeConfig: NodeConfigResponse | null = null;
  private activeProxies = new Map<string, { status: string; lastError?: string }>();
  private capabilities: Parameters<typeof renderFrpcToml>[0]['node']['capabilities'] = {
    terminal: true,
    endpointRuns: true,
    processes: true,
    metrics: true,
    publishRoutes: true,
    tcpForward: true,
    fileOps: false,
    updates: true,
  };

  private hosting: DatabaseHostingAgent;
  constructor(opts: AgentClientOpts) {
    this.hosting = new DatabaseHostingAgent(opts.nodeId, opts.hubUrl);
    this.opts = opts;
    if (opts.now) {
      this.bootAt = opts.now();
    }
    this.status_ = {
      paired: false,
      tunnelStatus: 'disconnected',
      bridgeRunning: false,
      bootId: this.bootId,
      bootAt: this.bootAt,
    };
  }

  status(): AgentStatus {
    return { ...this.status_ };
  }

  async start(): Promise<void> {
    const {
      hubUrl,
      pairingToken,
      nodeId,
      fetchImpl = fetch,
      writeFile = async (p, d) => fs.promises.writeFile(p, d, 'utf8'),
      mkdir = async (p, o) => {
        await fs.promises.mkdir(p, o);
      },
      ensureBinaryImpl = ensureBinary,
      startFrpcImpl = startFrpc,
      ptyBridgeFactory,
      setIntervalImpl = setInterval,
      binaryCacheDir = DEFAULT_BINARY_CACHE_DIR,
      configDir = DEFAULT_CONFIG_DIR,
      ptyListenPort = DEFAULT_PTY_LISTEN_PORT,
      heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
      hubRequestTimeoutMs = DEFAULT_HUB_REQUEST_TIMEOUT_MS,
      binaryVersion = DEFAULT_BINARY_VERSION,
      spawnImpl,
    } = this.opts;

    // 1. Pair
    const pairUrl = `${hubUrl}/api/fleet/nodes/${nodeId}/pair`;
    let pairRes: Response;
    try {
      pairRes = await fetchHubWithTimeout(
        fetchImpl,
        pairUrl,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${pairingToken}`,
            'Content-Type': 'application/json',
          },
        },
        hubRequestTimeoutMs
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.status_.lastError = `pair-error: ${message}`;
      throw err;
    }
    if (!pairRes.ok) {
      this.status_.tunnelStatus = 'auth_failed';
      this.status_.lastError = `pair-failed: ${pairRes.status}`;
      throw new Error(`pair-failed: ${pairRes.status}`);
    }
    const pairData = await safeJson<PairResponse>(pairRes);
    if (!pairData || !pairData.hub) {
      this.status_.tunnelStatus = 'auth_failed';
      this.status_.lastError = 'pair-failed: invalid-payload';
      throw new Error('pair-failed: invalid-payload');
    }
    this.pairResponse = pairData;
    this.status_.paired = true;
    this.activeProxies.clear();

    // 2. Fetch node config
    const nodeUrl = `${hubUrl}/api/fleet/nodes/${nodeId}`;
    let nodeRes: Response;
    try {
      nodeRes = await fetchHubWithTimeout(
        fetchImpl,
        nodeUrl,
        {
          method: 'GET',
          headers: {
            'x-servermon-proxy-config': 'saved',
            Authorization: `Bearer ${pairingToken}`,
          },
        },
        hubRequestTimeoutMs
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.status_.tunnelStatus = 'config_invalid';
      this.status_.lastError = `node-fetch-error: ${message}`;
      throw err;
    }
    if (!nodeRes.ok) {
      this.status_.tunnelStatus = 'config_invalid';
      this.status_.lastError = `node-fetch-failed: ${nodeRes.status}`;
      throw new Error(`node-fetch-failed: ${nodeRes.status}`);
    }
    const data = await safeJson<NodeConfigResponse | { node?: NodeConfigResponse }>(nodeRes);
    if (!data) {
      this.status_.tunnelStatus = 'config_invalid';
      this.status_.lastError = 'node-fetch-failed: invalid-payload';
      throw new Error('node-fetch-failed: invalid-payload');
    }
    this.nodeConfig = unwrapNodeConfig(data);

    // 3. Ensure frpc binary
    const binaries = await ensureBinaryImpl({
      cacheDir: binaryCacheDir,
      version: binaryVersion,
      fetchImpl,
      spawnImpl,
    });

    // 4. Render frpc.toml
    const rendered = renderFrpcToml({
      ptyListenPort: this.opts.ptyListenPort,
      serverAddr: this.pairResponse.hub.serverAddr,
      serverPort: this.pairResponse.hub.serverPort,
      authToken: this.pairResponse.hub.authToken,
      node: {
        slug: this.nodeConfig.slug ?? nodeId,
        frpcConfig: this.nodeConfig.frpcConfig,
        proxyRules: this.nodeConfig.proxyRules,
        capabilities: this.nodeConfig.capabilities ?? this.capabilities,
      },
    });

    // 5. Ensure config dir + write toml
    await mkdir(configDir, { recursive: true });
    const configPath = path.join(configDir, 'frpc.toml');
    await writeFile(configPath, rendered);

    // 6. Start frpc
    this.status_.tunnelStatus = 'reconnecting';
    try {
      this.frpHandle = startFrpcImpl({
        binary: binaries.frpc,
        configPath,
        spawnImpl,
        onLog: this.frpLogHandler(),
      });
      this.watchFrp(this.frpHandle);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.status_.tunnelStatus = 'config_invalid';
      this.status_.lastError = message;
      throw err;
    }

    // 7. Start pty bridge with random auth token
    this.ptyToken = crypto.randomBytes(32).toString('hex');
    const factory =
      ptyBridgeFactory ??
      ((port: number, token: string): AgentPtyBridge =>
        new AgentPtyBridge({ port, authToken: token }));
    this.bridge = factory(ptyListenPort, this.ptyToken);
    await this.bridge.start();
    this.status_.bridgeRunning = true;

    // 8. Heartbeat loop
    this.heartbeatTimer = setIntervalImpl(() => this.sendHeartbeat(), heartbeatIntervalMs);

    // Fire an initial heartbeat in the background; do not await start() on it.
    void this.sendHeartbeat();
  }

  async stop(): Promise<void> {
    const clearIntervalImplLocal = this.opts.clearIntervalImpl ?? clearInterval;
    if (this.heartbeatTimer) {
      clearIntervalImplLocal(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.frpHandle) {
      const handle = this.frpHandle;
      this.frpHandle = null;
      this.frpGeneration++;
      try {
        await handle.kill();
      } catch {
        // swallow
      }
      this.frpHandle = null;
    }
    if (this.bridge) {
      try {
        await this.bridge.stop();
      } catch {
        // swallow
      }
      this.bridge = null;
    }
    this.status_.bridgeRunning = false;
    this.status_.tunnelStatus = 'disconnected';
  }

  private frpGeneration = 0;
  private frpLogHandler() {
    const generation = ++this.frpGeneration;
    return (line: string) => {
      if (generation !== this.frpGeneration) return;
      this.log('info', 'agent.frpc.log', line);
      const clean = line.replace(/\u001b\[[0-9;]*[mGKH]/g, '');
      const match = clean.match(
        /\[([^\]]+)\]\s+start proxy (success|error|failed)(?:[:\s]+(.*))?/i
      );
      if (match) {
        const [, name, result, reason] = match;
        this.activeProxies.set(
          name,
          result.toLowerCase() === 'success'
            ? { status: 'active' }
            : { status: 'failed', lastError: reason || 'FRP rejected this proxy.' }
        );
        this.status_.tunnelStatus = 'connected';
      } else if (/login to server success/i.test(clean)) {
        this.status_.tunnelStatus = 'connected';
      } else if (/login to server failed|control connection closed/i.test(clean)) {
        this.status_.tunnelStatus = 'reconnecting';
        this.activeProxies.clear();
      } else return;
      if (this.status_.bridgeRunning) void this.sendHeartbeat();
    };
  }

  private watchFrp(handle: FrpHandle) {
    this.status_.frpcPid = handle.pid;
    void handle.onExit.then(({ code }) => {
      if (this.frpHandle !== handle) return;
      this.frpHandle = null;
      this.status_.tunnelStatus = 'disconnected';
      this.activeProxies.clear();
      this.log('error', 'agent.frpc.exited', 'FRP client exited with code ' + code);
      if (this.status_.bridgeRunning) void this.sendHeartbeat();
    });
  }

  private heartbeatInFlight?: Promise<void>;
  private heartbeatRequested = false;
  private sendHeartbeat(): Promise<void> {
    this.heartbeatRequested = true;
    if (!this.heartbeatInFlight) this.heartbeatInFlight = this.flushHeartbeats();
    return this.heartbeatInFlight;
  }

  private async flushHeartbeats() {
    try {
      while (this.heartbeatRequested) {
        this.heartbeatRequested = false;
        await this.postHeartbeat();
      }
    } finally {
      this.heartbeatInFlight = undefined;
    }
  }

  private async postHeartbeat(): Promise<void> {
    const {
      hubUrl,
      pairingToken,
      nodeId,
      fetchImpl = fetch,
      hubRequestTimeoutMs = DEFAULT_HUB_REQUEST_TIMEOUT_MS,
    } = this.opts;
    const url = `${hubUrl}/api/fleet/nodes/${nodeId}/heartbeat`;
    const nowDate = (this.opts.now ?? (() => new Date()))();

    let cpuLoad = 0;
    let ramUsed = 0;
    try {
      const load = await si.currentLoad();
      const mem = await si.mem();
      cpuLoad = load.currentLoad;
      ramUsed = mem.active;
    } catch {
      // ignore collection errors
    }

    let servermon: ServerMonStatus | undefined;
    let servermonBridge: ServerMonBridgeSnapshot | undefined;
    try {
      const collectStatus = this.opts.collectServerMonStatusImpl ?? collectServerMonStatus;
      servermon = await collectStatus({
        spawnImpl: this.opts.spawnImpl ?? realSpawn,
        fetchImpl,
        now: this.opts.now,
      });
      if (
        servermon.installed &&
        servermon.serviceState === 'running' &&
        servermon.healthStatus === 'healthy'
      ) {
        const collectBridge =
          this.opts.collectServerMonBridgeImpl ?? collectServerMonBridgeCapabilities;
        servermonBridge = await collectBridge({
          port: servermon.port,
          fetchImpl,
        });
      }
    } catch {
      servermon = undefined;
      servermonBridge = undefined;
    }

    const body = {
      nodeId,
      bootId: this.bootId,
      bootAt: this.bootAt.toISOString(),
      agentVersion: '0.0.0',
      frpcVersion: this.opts.binaryVersion ?? DEFAULT_BINARY_VERSION,
      hardware: {
        cpuCount: os.cpus().length,
        arch: os.arch(),
        osDistro: os.platform(),
        totalRam: os.totalmem(),
      },
      metrics: {
        uptime: os.uptime(),
        cpuLoad,
        ramUsed,
      },
      tunnel: {
        status: this.status_.tunnelStatus,
        connectedSince: this.bootAt.toISOString(),
      },
      proxyConfigHash: hashToml(proxyConfigKey(this.nodeConfig?.proxyRules ?? [])),
      proxies: (() => {
        const p = Array.from(this.activeProxies.entries()).map(([name, s]) => ({
          name,
          status: s.status,
          lastError: s.lastError,
        }));
        this.log(
          'debug',
          'agent.heartbeat.sending',
          `Agent sending ${p.length} proxies in heartbeat: ${JSON.stringify(p.map((x) => x.name))}`
        );
        return p;
      })(),
      capabilities: this.nodeConfig?.capabilities ?? this.capabilities,
      // Phase 2 simplification: include pty bridge auth token so the hub
      // can dial the local bridge when a user opens a terminal session.
      ptyBridge: {
        port: this.opts.ptyListenPort ?? DEFAULT_PTY_LISTEN_PORT,
        authToken: this.ptyToken,
      },
      servermon,
      hostingReport: this.hosting.snapshot(servermonBridge?.modules.databases.hostingVersion === 1),
      servermonBridge,
    };

    try {
      const res = await fetchHubWithTimeout(
        fetchImpl,
        url,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${pairingToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        },
        hubRequestTimeoutMs
      );
      if (res.ok) {
        this.status_.lastHeartbeatAt = nowDate;
        const data = await safeJson<{ commands?: AgentCommand[]; databaseHosting?: unknown }>(res);
        if (data?.databaseHosting)
          void this.hosting.apply(
            data.databaseHosting,
            servermonBridge?.modules.databases.hostingVersion === 1
          );
        if (data && Array.isArray(data.commands) && data.commands.length > 0) {
          let syncing = false;
          for (const cmd of data.commands) {
            if (cmd.command === 'reconcile') {
              if (syncing) continue;
              syncing = true;
            }
            void this.handleCommand(cmd);
          }
        }
      } else {
        this.status_.lastError = `heartbeat-failed: ${res.status}`;
        this.log('error', 'agent.heartbeat.failed', `Heartbeat failed with status ${res.status}`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.status_.lastError = `heartbeat-error: ${message}`;
      this.log('error', 'agent.heartbeat.error', `Heartbeat error: ${message}`);
    }
  }

  async handleCommand(cmd: unknown): Promise<void> {
    if (!isAgentCommand(cmd)) {
      this.log('error', 'agent.command.invalid', 'Received invalid command payload');
      return;
    }

    this.log('info', 'agent.command.received', `Received remote command: ${cmd.command}`, {
      commandId: cmd.id,
    });

    if (cmd.command === 'update') {
      void this.runAgentUpdateCommand(cmd.id, cmd.args);
    }

    if (cmd.command === 'install-servermon') {
      void this.handleInstallServerMon(cmd.id, cmd.args);
    }

    if (cmd.command === 'update-servermon') {
      void this.handleUpdateServerMon(cmd.id, cmd.args);
    }

    if (cmd.command === 'servermon-recheck') {
      void this.sendHeartbeat();
    }

    if (cmd.command === 'servermon-restart') {
      void this.runServerMonRestart(cmd.id);
    }

    if (cmd.command === 'endpoint-run') {
      void this.handleEndpointRun(cmd.id, cmd.args);
    }

    if (cmd.command === 'reconcile') {
      void this.syncConfig();
    }
  }

  private runAgentUpdateCommand(commandId: string, args: unknown): void {
    const updateOptions = parseAgentUpdateShellOptions(args);
    const updateCmd = buildAgentUpdateShell(updateOptions);
    const spawn = this.opts.spawnImpl ?? realSpawn;

    this.log('info', 'agent.update.starting', 'Executing remote update...', {
      commandId,
      mode: updateOptions.mode,
      versionTarget: updateOptions.versionTarget,
      releaseBaseUrl: updateOptions.releaseBaseUrl,
      sourceRef: updateOptions.sourceRef,
    });

    let child: ReturnType<typeof realSpawn>;
    try {
      child = spawn('bash', ['-c', updateCmd], {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log('error', 'agent.update.failed', `Agent update failed to start: ${message}`, {
        commandId,
        error: message,
      });
      void this.sendHeartbeat();
      return;
    }

    const writeLog = (level: 'info' | 'warn', chunk: Buffer) => {
      const message = chunk.toString().trim();
      if (!message) return;
      this.log(level, 'agent.update.log', message, { commandId });
      void this.sendHeartbeat();
    };

    child.stdout?.on('data', (chunk: Buffer) => writeLog('info', chunk));
    child.stderr?.on('data', (chunk: Buffer) => writeLog('warn', chunk));
    child.on('close', (code) => {
      const ok = code === 0;
      this.log(
        ok ? 'info' : 'error',
        ok ? 'agent.update.succeeded' : 'agent.update.failed',
        ok ? 'Agent update completed' : `Agent update exited with code ${code}`,
        { commandId, exitCode: code }
      );
      void this.sendHeartbeat();
    });
    child.on('error', (err) => {
      this.log('error', 'agent.update.failed', `Agent update failed: ${err.message}`, {
        commandId,
        error: err.message,
      });
      void this.sendHeartbeat();
    });
    child.unref?.();
  }

  private async runServerMonLifecycleCommand(opts: {
    commandId: string;
    command: string;
    commandArgs: string[];
    env?: NodeJS.ProcessEnv;
    redactText?: string;
    logPrefix: 'servermon.install' | 'servermon.update';
    label: string;
  }): Promise<void> {
    const spawn = this.opts.spawnImpl ?? realSpawn;
    const formatChunk = (chunk: Buffer): string => {
      const raw = chunk.toString();
      const cleaned = opts.redactText
        ? redactServerMonInstallText(raw, opts.redactText)
        : redactServerMonInstallText(raw);
      return cleaned.trim();
    };

    await new Promise<void>((resolve) => {
      let child: ReturnType<typeof realSpawn>;
      try {
        child = spawn(opts.command, opts.commandArgs, {
          ...(opts.env ? { env: opts.env } : {}),
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.log('error', `${opts.logPrefix}.failed`, `${opts.label} failed: ${message}`, {
          commandId: opts.commandId,
          error: message,
        });
        resolve();
        return;
      }

      child.stdout?.on('data', (chunk: Buffer) => {
        const message = formatChunk(chunk);
        if (message)
          this.log('info', `${opts.logPrefix}.log`, message, { commandId: opts.commandId });
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        const message = formatChunk(chunk);
        if (message)
          this.log('warn', `${opts.logPrefix}.log`, message, { commandId: opts.commandId });
      });
      child.on('close', (code) => {
        const ok = code === 0;
        this.log(
          ok ? 'info' : 'error',
          ok ? `${opts.logPrefix}.succeeded` : `${opts.logPrefix}.failed`,
          ok ? `${opts.label} completed` : `${opts.label} exited with code ${code}`,
          { commandId: opts.commandId, exitCode: code }
        );
        void this.sendHeartbeat();
        resolve();
      });
      child.on('error', (err) => {
        this.log('error', `${opts.logPrefix}.failed`, `${opts.label} failed: ${err.message}`, {
          commandId: opts.commandId,
          error: err.message,
        });
        void this.sendHeartbeat();
        resolve();
      });
    });
  }

  private async handleInstallServerMon(commandId: string, args: unknown): Promise<void> {
    const installArgs = (
      args && typeof args === 'object' ? args : {}
    ) as InstallServerMonCommandArgs;
    const mongoUri = typeof installArgs.mongoUri === 'string' ? installArgs.mongoUri : '';
    const port = typeof installArgs.port === 'number' ? installArgs.port : DEFAULT_SERVERMON_PORT;
    const skipMongo = installArgs.skipMongo !== false;
    const allowRoot = installArgs.allowRoot !== false;
    const installMode = installArgs.installMode === 'source' ? 'source' : 'release';
    const versionTarget =
      typeof installArgs.versionTarget === 'string' && installArgs.versionTarget.trim()
        ? installArgs.versionTarget.trim()
        : 'latest';
    const releaseBaseUrl =
      typeof installArgs.releaseBaseUrl === 'string' && installArgs.releaseBaseUrl.trim()
        ? installArgs.releaseBaseUrl.trim()
        : undefined;
    const sourceRef =
      typeof installArgs.sourceRef === 'string' && installArgs.sourceRef.trim()
        ? installArgs.sourceRef.trim()
        : 'main';

    if (!mongoUri) {
      this.log('error', 'servermon.install.failed', 'ServerMon install missing MongoDB URI', {
        commandId,
      });
      return;
    }

    const [command, commandArgs] = buildInstallServerMonCommand({
      mongoUri,
      port,
      skipMongo,
      allowRoot,
      installMode,
      versionTarget,
      releaseBaseUrl,
      sourceRef,
    });
    this.log('info', 'servermon.install.starting', 'Starting ServerMon install', {
      commandId,
      port,
      skipMongo,
      allowRoot,
      installMode,
      versionTarget: installMode === 'release' ? versionTarget : undefined,
      sourceRef: installMode === 'source' ? sourceRef : undefined,
    });

    await this.runServerMonLifecycleCommand({
      commandId,
      command,
      commandArgs,
      env: {
        ...process.env,
        SERVERMON_INSTALL_MONGO_URI: mongoUri,
        SERVERMON_INSTALL_PORT: String(port),
      },
      redactText: mongoUri,
      logPrefix: 'servermon.install',
      label: 'ServerMon install',
    });
  }

  private async handleUpdateServerMon(commandId: string, args: unknown): Promise<void> {
    const updateArgs = (
      args && typeof args === 'object' ? args : {}
    ) as InstallServerMonCommandArgs;
    const installMode = updateArgs.installMode === 'release' ? 'release' : 'source';
    const versionTarget =
      typeof updateArgs.versionTarget === 'string' && updateArgs.versionTarget.trim()
        ? updateArgs.versionTarget.trim()
        : 'latest';
    const releaseBaseUrl =
      typeof updateArgs.releaseBaseUrl === 'string' && updateArgs.releaseBaseUrl.trim()
        ? updateArgs.releaseBaseUrl.trim()
        : undefined;
    const sourceRef =
      typeof updateArgs.sourceRef === 'string' && updateArgs.sourceRef.trim()
        ? updateArgs.sourceRef.trim()
        : 'main';

    const [command, commandArgs] = buildUpdateServerMonCommand({
      installMode,
      versionTarget,
      releaseBaseUrl,
      sourceRef,
    });
    this.log('info', 'servermon.update.starting', 'Starting ServerMon update', {
      commandId,
      installMode,
      versionTarget: installMode === 'release' ? versionTarget : undefined,
      sourceRef: installMode === 'source' ? sourceRef : undefined,
    });

    await this.runServerMonLifecycleCommand({
      commandId,
      command,
      commandArgs,
      env: process.env,
      logPrefix: 'servermon.update',
      label: 'ServerMon update',
    });
  }

  private async runServerMonRestart(commandId: string): Promise<void> {
    const spawn = this.opts.spawnImpl ?? realSpawn;
    await new Promise<void>((resolve) => {
      const child = spawn('systemctl', ['restart', 'servermon'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderr = '';
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on('close', (code) => {
        this.log(
          code === 0 ? 'info' : 'error',
          code === 0 ? 'servermon.restart.succeeded' : 'servermon.restart.failed',
          code === 0 ? 'ServerMon restarted' : `ServerMon restart failed: ${stderr.trim()}`,
          { commandId, exitCode: code }
        );
        void this.sendHeartbeat();
        resolve();
      });
      child.on('error', (err) => {
        this.log('error', 'servermon.restart.failed', `ServerMon restart failed: ${err.message}`, {
          commandId,
          error: err.message,
        });
        void this.sendHeartbeat();
        resolve();
      });
    });
  }

  /**
   * Syncs node configuration from the hub and restarts frpc if needed.
   */
  private syncQueue = Promise.resolve();
  public syncConfig(): Promise<void> {
    this.syncQueue = this.syncQueue.then(() => this.applyConfig());
    return this.syncQueue;
  }
  private async applyConfig(): Promise<void> {
    const {
      hubUrl,
      nodeId,
      pairingToken,
      fetchImpl = fetch,
      writeFile = async (p, d) => fs.promises.writeFile(p, d, 'utf8'),
      mkdir = async (p, o) => {
        await fs.promises.mkdir(p, o);
      },
      ensureBinaryImpl = ensureBinary,
      startFrpcImpl = startFrpc,
      configDir = DEFAULT_CONFIG_DIR,
      hubRequestTimeoutMs = DEFAULT_HUB_REQUEST_TIMEOUT_MS,
    } = this.opts;

    try {
      this.log('info', 'agent.sync.starting', 'Syncing node configuration...');

      // 1. Fetch node config
      const nodeUrl = `${hubUrl}/api/fleet/nodes/${nodeId}`;
      const nodeRes = await fetchHubWithTimeout(
        fetchImpl,
        nodeUrl,
        {
          method: 'GET',
          headers: {
            'x-servermon-proxy-config': 'saved',
            Authorization: `Bearer ${pairingToken}`,
          },
        },
        hubRequestTimeoutMs
      );
      if (!nodeRes.ok) {
        throw new Error(`node-fetch-failed: ${nodeRes.status}`);
      }
      const data = await safeJson<NodeConfigResponse | { node?: NodeConfigResponse }>(nodeRes);
      if (!data) {
        throw new Error('node-fetch-failed: invalid-payload');
      }
      const nextConfig = unwrapNodeConfig(data);

      // 2. Render frpc.toml
      if (!this.pairResponse) {
        throw new Error('agent not paired');
      }

      const rendered = renderFrpcToml({
        ptyListenPort: this.opts.ptyListenPort,
        serverAddr: this.pairResponse.hub.serverAddr,
        serverPort: this.pairResponse.hub.serverPort,
        authToken: this.pairResponse.hub.authToken,
        node: {
          slug: nextConfig.slug ?? nodeId,
          frpcConfig: nextConfig.frpcConfig,
          proxyRules: nextConfig.proxyRules,
          capabilities: nextConfig.capabilities ?? this.capabilities,
        },
      });

      // 3. Ensure config dir + write toml
      await mkdir(configDir, { recursive: true });
      const configPath = path.join(configDir, 'frpc.toml');
      await writeFile(configPath, rendered);

      // 4. Restart frpc
      this.log('info', 'agent.frpc.restarting', 'Restarting FRP client with new configuration...');
      // Re-ensure binaries (in case they were deleted or version changed)
      const binaries = await ensureBinaryImpl({
        cacheDir: this.opts.binaryCacheDir ?? DEFAULT_BINARY_CACHE_DIR,
        version: this.opts.binaryVersion ?? DEFAULT_BINARY_VERSION,
        fetchImpl,
        spawnImpl: this.opts.spawnImpl ?? realSpawn,
      });

      const previous = this.frpHandle;
      this.frpHandle = null;
      this.frpGeneration++;
      this.status_.tunnelStatus = 'reconnecting';
      this.activeProxies.clear();
      if (previous) await previous.kill();
      this.nodeConfig = nextConfig;
      this.frpHandle = startFrpcImpl({
        binary: binaries.frpc,
        configPath,
        spawnImpl: this.opts.spawnImpl ?? realSpawn,
        onLog: this.frpLogHandler(),
      });

      this.watchFrp(this.frpHandle);
      this.log(
        'info',
        'agent.sync.finished',
        'FRP client restarted. Waiting for proxy confirmation.'
      );
      void this.sendHeartbeat();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log('error', 'agent.sync.failed', `Configuration sync failed: ${message}`);
    }
  }

  private async handleEndpointRun(commandId: string, args: unknown): Promise<void> {
    const endpointArgs = (args && typeof args === 'object' ? args : {}) as Partial<EndpointRunArgs>;
    const {
      endpointId,
      endpointSlug,
      scriptLang,
      scriptContent,
      timeout,
      envVars,
      payload,
      method,
    } = endpointArgs;

    if (!scriptLang || !scriptContent || !endpointSlug) {
      this.log('error', 'endpoint.failed', 'Endpoint command missing required arguments', {
        commandId,
        endpointId,
        endpointSlug,
      });
      return;
    }

    this.log('info', 'agent.endpoint.starting', `Executing fleet endpoint: ${endpointSlug}`, {
      commandId,
      endpointId,
      endpointSlug,
    });

    const config: ScriptExecutionConfig = {
      scriptLang,
      scriptContent,
      timeout,
      envVars,
      slug: endpointSlug,
    };

    const input: ExecutionInput = {
      method: method || 'GET',
      body: typeof payload === 'string' ? payload : JSON.stringify(payload || {}),
      headers: {
        'x-servermon-fleet-dispatch': 'true',
        'x-servermon-command-id': commandId,
      },
      query: {},
    };

    try {
      const result = await executeScript(config, input);
      const isSuccess = result.statusCode === 200;

      this.log(
        isSuccess ? 'info' : 'error',
        isSuccess ? 'endpoint.succeeded' : 'endpoint.failed',
        isSuccess
          ? `Endpoint ${endpointSlug} succeeded`
          : `Endpoint ${endpointSlug} failed: ${result.error || 'Unknown error'}`,
        {
          commandId,
          endpointId,
          endpointSlug,
          statusCode: result.statusCode,
          duration: result.duration,
          stdout: result.stdout,
          stderr: result.stderr,
          error: result.error,
        }
      );

      // Force a heartbeat to report the result immediately
      void this.sendHeartbeat();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log('error', 'endpoint.failed', `Endpoint ${endpointSlug} crashed: ${message}`, {
        commandId,
        endpointId,
        endpointSlug,
        error: message,
      });
      void this.sendHeartbeat();
    }
  }

  private log(
    level: string,
    eventType: string,
    message: string,
    metadata?: Record<string, unknown>
  ): void {
    if (!this.opts.logEntry) return;
    try {
      this.opts.logEntry({ level, eventType, message, metadata });
    } catch {
      // swallow
    }
  }
}
