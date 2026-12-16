export type AppTemplateId = 'nextjs' | 'static';

export const MANAGED_APP_STATUSES = [
  'draft',
  'deploying',
  'running',
  'failed',
  'stopped',
  'unknown',
] as const;
export type ManagedAppStatus = (typeof MANAGED_APP_STATUSES)[number];
export type AppSourceType = 'local' | 'git';
export type AppAutoUpdateStatus = 'idle' | 'updated' | 'unchanged' | 'failed';
export type AppOperationType = 'deploy' | 'update' | 'rollback' | 'delete';
export type AppOperationStatus = 'running' | 'succeeded' | 'failed' | 'unchanged';
export type AppExecutionEngine = 'legacy' | 'v2';
export type AppV2OperationStatus =
  | 'queued'
  | 'running'
  | 'cancel_requested'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'unchanged';
export type AppV2OperationPhase =
  | 'queued'
  | 'claiming'
  | 'preflight'
  | 'source'
  | 'install'
  | 'build'
  | 'stage'
  | 'activate'
  | 'health'
  | 'routing'
  | 'tls'
  | 'finalize'
  | 'cleanup'
  | 'terminal';

export interface AppStageUpdate {
  phase: Exclude<AppV2OperationPhase, 'queued' | 'claiming' | 'terminal'>;
  state: 'started' | 'completed' | 'failed' | 'skipped';
  message: string;
}

export interface AppCommands {
  install: string;
  build: string;
  start: string;
}

export interface AppRelease {
  commitSha?: string;
  id: string;
  status: 'building' | 'active' | 'failed' | 'superseded';
  createdAt: string;
  activatedAt?: string;
  error?: string;
  logs: string[];
}

export interface AppOperation {
  queueOperationId?: string;
  trigger?: 'auto' | 'manual';
  id: string;
  type: AppOperationType;
  status: AppOperationStatus;
  title: string;
  step: string;
  startedAt: string;
  deadlineAt?: string;
  completedAt?: string;
  releaseId?: string;
  commitSha?: string;
  error?: string;
  errorCode?: string;
  logs: string[];
}

export interface AcceptedAppOperation {
  trigger?: 'auto' | 'manual';
  scheduleGeneration?: number;
  scheduledFor?: string;
  id: string;
  appId: string;
  type: AppOperationType;
  status: AppV2OperationStatus;
  phase: AppV2OperationPhase;
  createdAt: string;
  startedAt?: string;
  deadlineAt?: string;
  completedAt?: string;
  workerId?: string;
  error?: string;
  errorCode?: string;
}

export interface AppOperationEventDTO {
  operationId: string;
  appId: string;
  sequence: number;
  type: 'created' | 'progress' | 'log' | 'warning' | 'error' | 'status';
  status?: AppV2OperationStatus;
  phase?: AppV2OperationPhase;
  message: string;
  details?: Record<string, unknown>;
  createdAt: string;
}

export interface EnqueuedAppOperationResponse {
  operation: AcceptedAppOperation;
  links: {
    self: string;
    events: string;
    cancel: string;
  };
}

export interface AppLogEntry {
  timestamp: string;
  priority: 'emerg' | 'alert' | 'crit' | 'err' | 'warning' | 'notice' | 'info' | 'debug';
  message: string;
  unit: string;
  pid?: number;
}

export interface AppRuntimeSnapshot {
  available: boolean;
  serviceName: string;
  activeState?: string;
  subState?: string;
  mainPid?: number;
  cpuPercent?: number;
  memoryBytes?: number;
  memoryPercent?: number;
  uptimeSeconds?: number;
  restartCount?: number;
  checkedAt: string;
  error?: string;
}

export interface ManagedAppDTO {
  id: string;
  name: string;
  slug: string;
  templateId: AppTemplateId;
  sourceType: AppSourceType;
  sourcePath?: string;
  git?: {
    url: string;
    branch: string;
    subfolder?: string;
    currentSha?: string;
    deployedSha?: string;
    lastCheckedAt?: string;
    lastUpdatedAt?: string;
    autoUpdate: AppAutoUpdate;
  };
  domain: string;
  visibility?: 'public' | 'private';
  port: number;
  commands: AppCommands;
  envVars: Record<string, string>;
  healthCheckPath: string;
  tlsEnabled: boolean;
  status: ManagedAppStatus;
  runtime?: AppRuntimeSnapshot;
  currentReleaseId?: string;
  releases: AppRelease[];
  operations: AppOperation[];
  dns?: DnsInstructions;
  createdAt?: string;
  updatedAt?: string;
  lastDeployedAt?: string;
}

export interface AppAutoUpdate {
  scheduleGeneration?: number;
  lastAttemptAt?: string;
  lastCheckCompletedAt?: string;
  lastSuccessfulDeployAt?: string;
  lastOperationId?: string;
  lastScheduledFor?: string;
  consecutiveFailures?: number;
  retryAt?: string;
  observedRemoteSha?: string;
  pauseReason?: 'rollback';
  operationStatus?: AppV2OperationStatus;
  operationPhase?: AppV2OperationPhase;
  blockReason?:
    | 'worker_unavailable'
    | 'scheduler_stale'
    | 'operation_active'
    | 'retry_backoff'
    | 'disabled'
    | 'paused_after_rollback';
  enabled: boolean;
  intervalMinutes: number;
  nextRunAt?: string;
  lastRunAt?: string;
  lastStatus?: AppAutoUpdateStatus;
  lastError?: string;
}

export interface AppsAutomationHealth {
  serverTime: string;
  worker: {
    status: 'healthy' | 'missing' | 'stale' | 'not_running';
    workerId?: string;
    lastSeenAt?: string;
  };
  scheduler: {
    status: 'healthy' | 'starting' | 'stale' | 'error' | 'unavailable';
    lastScanStartedAt?: string;
    lastScanCompletedAt?: string;
    lastSuccessfulScanAt?: string;
    lastError?: string;
    checked?: number;
    queued?: number;
    busy?: number;
    blocked?: number;
    failedToQueue?: number;
  };
}

export interface AppTemplate {
  id: AppTemplateId;
  name: string;
  description: string;
  defaultHealthCheckPath: string;
  requiredCommands: Array<keyof AppCommands>;
  todos: string[];
}

export interface DnsInstructions {
  type: 'A';
  name: string;
  value: string;
  summary: string;
}

export interface AppsSettings {
  releaseRetention: number;
}

export interface CreateManagedAppInput {
  name: string;
  sourceType?: AppSourceType;
  sourcePath?: string;
  gitUrl?: string;
  gitSubfolder?: string;
  gitBranch?: string;
  autoUpdate?: {
    enabled?: boolean;
    intervalMinutes?: number;
  };
  domain: string;
  visibility?: 'public' | 'private';
  port: number;
  commands: AppCommands;
  envVars?: Record<string, string>;
  healthCheckPath?: string;
  tlsEnabled?: boolean;
  templateId?: AppTemplateId;
}
