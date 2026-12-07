import mongoose from 'mongoose';
import { metricsService } from '@/lib/metrics';

const startedAt = Date.now();

export function getHealthSnapshot() {
  const uptimeMs = Date.now() - startedAt;
  const uptimeSec = Math.floor(uptimeMs / 1000);

  let dbStatus: 'connected' | 'disconnected' | 'error' = 'disconnected';
  try {
    const state = mongoose.connection.readyState;
    dbStatus = state === 1 ? 'connected' : 'disconnected';
  } catch {
    dbStatus = 'error';
  }

  let latest = null;
  let sseConnections = 0;
  let metricsError = false;

  try {
    latest = metricsService.getCurrent();
    sseConnections = metricsService.getConnectionCount();
  } catch {
    metricsError = true;
  }

  const healthy = dbStatus === 'connected' && latest != null && !metricsError;

  return {
    status: healthy ? 'ok' : 'degraded',
    uptime: uptimeSec,
    database: dbStatus,
    metrics: latest ? { cpu: latest.cpu, memory: latest.memory } : null,
    sseConnections,
    timestamp: new Date().toISOString(),
  } as const;
}
