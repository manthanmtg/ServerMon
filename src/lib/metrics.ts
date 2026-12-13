import si from 'systeminformation';
import { EventEmitter } from 'events';
import { createLogger } from './logger';

const log = createLogger('metrics');

export interface BatteryMetric {
  hasBattery: boolean;
  percent: number;
  isCharging: boolean;
  acConnected: boolean;
  timeRemaining: number;
  cycleCount?: number;
  maxCapacity?: number;
  designedCapacity?: number;
}

export interface SystemMetric {
  timestamp: string;
  serverTimestamp: string;
  cpu: number;
  memory: number;
  cpuCores: number;
  memTotal: number;
  memUsed: number;
  uptime: number;
  swapTotal: number;
  swapUsed: number;
  swapFree: number;
  battery?: BatteryMetric | null;
  disks: {
    fs: string;
    type: string;
    size: number;
    used: number;
    available: number;
    use: number;
    mount: string;
  }[];
  io: {
    r_sec: number;
    w_sec: number;
    t_sec: number;
    r_wait: number;
    w_wait: number;
  } | null;
}

const MAX_HISTORY = 120;
const POLL_INTERVAL_MS = 2000;
const BATTERY_POLL_INTERVAL_MS = 15000;
const MAX_SSE_CONNECTIONS = 20;

function toBatteryMetric(
  raw: Awaited<ReturnType<typeof si.battery>> | null | undefined
): BatteryMetric | null {
  if (!raw || !raw.hasBattery) return null;
  return {
    hasBattery: true,
    percent: Number.isFinite(raw.percent) ? Math.max(0, Math.min(100, raw.percent)) : 0,
    isCharging: Boolean(raw.isCharging),
    acConnected: Boolean(raw.acConnected),
    timeRemaining: Number.isFinite(raw.timeRemaining) ? raw.timeRemaining : -1,
    ...(Number.isFinite(raw.cycleCount) && raw.cycleCount >= 0
      ? { cycleCount: raw.cycleCount }
      : {}),
    ...(Number.isFinite(raw.maxCapacity) && raw.maxCapacity > 0
      ? { maxCapacity: raw.maxCapacity }
      : {}),
    ...(Number.isFinite(raw.designedCapacity) && raw.designedCapacity > 0
      ? { designedCapacity: raw.designedCapacity }
      : {}),
  };
}

class MetricsService extends EventEmitter {
  private static instance: MetricsService;
  private history: SystemMetric[] = [];
  private latest: SystemMetric | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private activeConnections = 0;
  private cpuCores = 0;
  private memTotal = 0;
  private hasBattery: boolean | null = null;
  private cachedBattery: BatteryMetric | null = null;
  private lastBatteryPoll = 0;

  private initialized = false;

  private constructor() {
    super();
  }

  private async pollBattery(): Promise<void> {
    if (typeof si.battery !== 'function') {
      this.hasBattery = false;
      this.cachedBattery = null;
      return;
    }
    try {
      const raw = await si.battery();
      const parsed = toBatteryMetric(raw);
      this.hasBattery = parsed !== null;
      this.cachedBattery = parsed;
      this.lastBatteryPoll = Date.now();
    } catch {
      if (this.hasBattery === null) {
        this.hasBattery = false;
      }
    }
  }

  private async ensureInitialized() {
    if (this.initialized) return;
    this.initialized = true;
    try {
      const [cpu, mem] = await Promise.all([si.cpu(), si.mem(), this.pollBattery()]);
      this.cpuCores = cpu.cores;
      this.memTotal = mem.total;
    } catch (err) {
      log.error('Failed to get static system info', err);
    }
    this.startPolling();
  }

  public static getInstance(): MetricsService {
    if (!MetricsService.instance) {
      MetricsService.instance = new MetricsService();
    }
    return MetricsService.instance;
  }

  private startPolling() {
    const poll = async () => {
      try {
        const shouldRefreshBattery =
          this.hasBattery === true && Date.now() - this.lastBatteryPoll >= BATTERY_POLL_INTERVAL_MS;

        const [cpu, mem, time, disks, fsStats] = await Promise.all([
          si.currentLoad(),
          si.mem(),
          si.time(),
          si.fsSize(),
          si.fsStats(),
          ...(shouldRefreshBattery ? [this.pollBattery()] : []),
        ]);

        const metric: SystemMetric = {
          timestamp: new Date().toLocaleTimeString(),
          serverTimestamp: new Date().toISOString(),
          cpu: cpu.currentLoad,
          memory: (mem.active / mem.total) * 100,
          cpuCores: this.cpuCores,
          memTotal: mem.total,
          memUsed: mem.active,
          swapTotal: mem.swaptotal,
          swapUsed: mem.swapused,
          swapFree: mem.swapfree,
          uptime: time.uptime,
          ...(this.cachedBattery ? { battery: this.cachedBattery } : {}),
          disks: disks.map((d) => ({
            fs: d.fs,
            type: d.type,
            size: d.size,
            used: d.used,
            available: d.available,
            use: d.use,
            mount: d.mount,
          })),
          io: fsStats
            ? {
                r_sec: Math.max(0, fsStats.rx_sec ?? 0),
                w_sec: Math.max(0, fsStats.wx_sec ?? 0),
                t_sec: Math.max(0, fsStats.rx_sec ?? 0) + Math.max(0, fsStats.wx_sec ?? 0),
                r_wait: 0, // systeminformation doesn't provide wait per device in fsStats easily
                w_wait: 0,
              }
            : null,
        };

        this.latest = metric;
        this.history.push(metric);
        if (this.history.length > MAX_HISTORY) {
          this.history = this.history.slice(-MAX_HISTORY);
        }
        this.emit('metric', metric);
      } catch (err) {
        log.error('Failed to poll system metrics', err);
      }
    };

    poll();
    this.pollTimer = setInterval(poll, POLL_INTERVAL_MS);
  }

  public getCurrent(): SystemMetric | null {
    return this.latest;
  }

  public getHistory(): SystemMetric[] {
    return [...this.history];
  }

  public canAcceptConnection(): boolean {
    return this.activeConnections < MAX_SSE_CONNECTIONS;
  }

  public registerConnection(): void {
    this.activeConnections++;
    this.ensureInitialized();
    log.debug(`SSE connection opened (active: ${this.activeConnections})`);
  }

  public unregisterConnection(): void {
    this.activeConnections = Math.max(0, this.activeConnections - 1);
    log.debug(`SSE connection closed (active: ${this.activeConnections})`);
  }

  public getConnectionCount(): number {
    return this.activeConnections;
  }

  public shutdown(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    log.info('Metrics service shut down');
  }
}

export const metricsService = MetricsService.getInstance();
