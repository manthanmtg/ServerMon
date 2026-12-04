export const WAHA_SESSION_STATUSES = [
  'STOPPED',
  'STARTING',
  'SCAN_QR',
  'NEEDS_PASSKEY',
  'WORKING',
  'FAILED',
  'UNKNOWN',
] as const;

export type WahaSessionStatus = (typeof WAHA_SESSION_STATUSES)[number];

export interface WahaSession {
  name: string;
  status: WahaSessionStatus;
  rawStatus?: string;
  reason?: string;
}

export interface WahaContainerInfo {
  containerFound: boolean;
  state?: string;
  status?: string;
  startedAt?: string;
  ports?: string;
}

export interface WahaSessionsSnapshot {
  instanceId: string;
  instanceName: string;
  baseUrl: string;
  sessions: WahaSession[];
  container: WahaContainerInfo;
  healthy: boolean;
  checkedAt: string;
  error?: string;
}

export type WahaSessionAction = 'start' | 'stop' | 'restart' | 'logout' | 'qr';

export type WahaDeploymentStatus = 'pending' | 'deploying' | 'running' | 'failed';

export interface WahaDeploymentDTO {
  managed: boolean;
  bindAddress?: string;
  port?: number;
  imageTag?: string;
  dataPath?: string;
  status?: WahaDeploymentStatus;
  logs?: string[];
  deployedAt?: string | null;
}

export interface WahaInstanceDTO {
  id: string;
  name: string;
  slug: string;
  baseUrl: string;
  apiKeyMasked: string;
  enabled: boolean;
  notes?: string;
  containerName?: string;
  deployment?: WahaDeploymentDTO | null;
  lastHealthAt?: string | null;
  lastHealthy?: boolean | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}
