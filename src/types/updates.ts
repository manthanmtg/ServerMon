export type UpdateRunType = 'servermon' | 'agent' | 'packages' | 'combined' | 'unknown';
export type UpdateRunTrigger = 'manual' | 'scheduled';
export type LocalAutoUpdateTarget = 'servermon' | 'agent';

export interface ProcessIdentity {
  pid: number;
  startTimeTicks?: string;
  bootId?: string;
}

export interface UpdateRunStatus {
  runId: string;
  timestamp: string;
  type?: UpdateRunType;
  trigger?: UpdateRunTrigger;
  status: 'running' | 'completed' | 'failed' | 'skipped' | 'unknown';
  pid: number;
  exitCode: number | null;
  startedAt: string;
  finishedAt?: string;
  logContent?: string;
  managed?: boolean;
  admissionState?: 'pending' | 'admitted' | 'rejected';
  launcherIdentity?: ProcessIdentity;
  wrapperIdentity?: ProcessIdentity;
}

export interface LocalUpdateReadiness {
  target: LocalAutoUpdateTarget;
  ready: boolean;
  installed: boolean;
  state: 'ready' | 'not-installed' | 'unavailable';
  reason?: string;
  installMode?: 'release' | 'source' | 'unknown';
  versionTarget?: string;
  managedAvailable: boolean;
}

export type LocalUpdateLaunchResult =
  | {
      status: 'accepted';
      success: true;
      runId: string;
      target?: UpdateRunType;
      pid?: number;
      startedAt: string;
      message: string;
    }
  | {
      status: 'busy';
      success: false;
      runId?: string;
      message: string;
    }
  | {
      status: 'unsupported';
      success: false;
      message: string;
    }
  | {
      status: 'uncertain';
      success: false;
      runId: string;
      message: string;
    }
  | {
      status: 'failed';
      success: false;
      runId?: string;
      message: string;
    };

export interface ServermonAgentStatus {
  serviceName: string;
  installed: boolean;
  active: boolean;
  enabled: boolean;
  installMode?: 'release' | 'source' | 'unknown';
  versionTarget?: string;
  loadState?: string;
  activeState?: string;
  unitFileState?: string;
  fragmentPath?: string;
  repoDir?: string;
  updateSupported: boolean;
  message?: string;
}

export interface LocalAutoUpdateSettings {
  enabled: boolean;
  time: string;
  timezone: string;
  missedRunGraceMinutes?: number;
  missedRunMaxRetries?: number;
  lastRunStatus?: UpdateRunStatus['status'];
  lastRunAt?: string;
  lastRunMessage?: string;
}

export interface LocalAutoUpdateScheduleState {
  enabled: boolean;
  nextRunAt: string | null;
  localDate: string;
  localTime: string;
  timezone: string;
}
