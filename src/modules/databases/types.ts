export type DatabaseTemplateId = 'mongo' | 'postgres' | 'mysql';
export type ManagedDatabaseStatus =
  | 'draft'
  | 'deploying'
  | 'running'
  | 'stopped'
  | 'failed'
  | 'unknown';
export type DatabaseSslMode = 'disable' | 'prefer' | 'require';
export type DatabaseRestartPolicy = 'unless-stopped' | 'always' | 'on-failure' | 'no';
export type DatabaseRuntimeAction = 'start' | 'stop' | 'restart';
export type DatabaseExplorerStatus = 'stopped' | 'starting' | 'running' | 'failed';
export type DatabaseExplorerKind = 'mongo-express' | 'pgweb' | 'phpmyadmin';

export interface DatabaseTemplate {
  id: DatabaseTemplateId;
  name: string;
  description: string;
  image: string;
  versions: string[];
  defaultVersion: string;
  defaultPort: number;
  internalPort: number;
  dataMountPath: string;
  defaultUsername: string;
  defaultDatabaseName: string;
}

export interface DatabaseConnectionDetails {
  uri?: string;
  maskedUri: string;
  cli: string;
  host: string;
  port: number;
  databaseName: string;
}

export interface DatabaseObservation {
  checkedAt: string;
  healthy: boolean;
  expiresAt?: string;
  connections?: number;
  sizeBytes?: number;
  slowQueries?: number;
  replication?: string;
  lagSeconds?: number;
  failover?: boolean;
  pointInTimeRecovery?: boolean;
  latencyMs?: number;
  cpu?: string;
  memory?: string;
  diskFreeBytes?: number;
  restarts?: number;
  binding?: string;
  error?: string;
}
export interface DatabaseJob {
  id: string;
  action: string;
  actor: string;
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'interrupted';
  stage: string;
  updatedAt: string;
}
export interface ManagedDatabaseDTO {
  managedBy?: { name: string; available: boolean; url?: string };
  revision?: number;
  backupHours?: number;
  certificateHost?: string;
  lastBackupAt?: string;
  retiredAt?: string;
  legacy?: boolean;
  reader?: boolean;
  observed?: DatabaseObservation;
  operation?: DatabaseJob;
  setup?: { stage: 'deploy' | 'backup' | 'publish' | 'failed'; error?: string };
  restoring?: boolean;
  memoryMb?: number;
  cpus?: number;
  endpoint?: {
    tlsMode?: 'letsencrypt' | 'private';
    tlsExpiresAt?: string;
    renewalFailed?: boolean;
    srv?: import('./connections').SrvStatus;
    host: string;
    port: number;
    status: string;
    cidrs: string[];
    allowAll?: boolean;
    firewall?: 'managed' | 'missing' | 'unavailable';
    lastExternalConnectionAt?: string;
    connections: number;
  };
  id: string;
  name: string;
  slug: string;
  templateId: DatabaseTemplateId;
  version: string;
  image: string;
  host: string;
  port: number;
  internalPort: number;
  username: string;
  databaseName: string;
  dataPath: string;
  publicRoute: boolean;
  bindAddress: '127.0.0.1' | '0.0.0.0';
  sslMode: DatabaseSslMode;
  restartPolicy: DatabaseRestartPolicy;
  status: ManagedDatabaseStatus;
  containerId?: string;
  containerName?: string;
  connection: DatabaseConnectionDetails;
  explorer: {
    status: DatabaseExplorerStatus;
    kind: DatabaseExplorerKind;
    image?: string;
    containerName?: string;
    port?: number;
    proxyPath?: string;
    logs: string[];
    startedAt?: string;
    lastAccessedAt?: string;
    idleTimeoutMinutes: number;
    idleExpiresAt?: string;
  };
  securityNotes: string[];
  logs: string[];
  createdAt?: string;
  updatedAt?: string;
  lastDeployedAt?: string;
}

export interface CreateManagedDatabaseInput {
  name: string;
  templateId: DatabaseTemplateId;
  version: string;
  port: number;
  username: string;
  password: string;
  databaseName: string;
  publicRoute: boolean;
  publicHost?: string;
  dataRoot?: string;
  backupHours?: number;
  memoryMb?: number;
  cpus?: number;
  sslMode: DatabaseSslMode;
  restartPolicy?: DatabaseRestartPolicy;
  extraEnv?: Record<string, string>;
}
