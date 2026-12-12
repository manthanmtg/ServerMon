import type {
  AIRunnerAutoflowDTO,
  AIRunnerAutoflowItemDTO,
  AIRunnerProfileDTO,
  AIRunnerPromptDTO,
  AIRunnerPromptTemplateDTO,
  AIRunnerRunDTO,
  AIRunnerScheduleDTO,
  AIRunnerWorkspaceDTO,
} from '../types';

export type {
  AIRunnerAutoflowDTO,
  AIRunnerAutoflowItemDTO,
  AIRunnerProfileDTO,
  AIRunnerPromptDTO,
  AIRunnerPromptTemplateDTO,
  AIRunnerRunDTO,
  AIRunnerScheduleDTO,
  AIRunnerWorkspaceDTO,
};

export type ViewTab =
  | 'prompts'
  | 'schedules'
  | 'autoflows'
  | 'autoflow-runs'
  | 'history'
  | 'settings'
  | 'logs';

export type HistoryDetailSection = 'summary' | 'output' | 'command' | 'metadata' | 'resources';

export type RunnerSettingsSection = 'profiles' | 'workspaces' | 'templates' | 'runtime' | 'bundle';

export type ProfileFormState = Omit<
  AIRunnerProfileDTO,
  '_id' | 'createdAt' | 'updatedAt' | 'locked' | 'lockedAt' | 'lockedUntil'
>;

export type PromptFormState = Omit<AIRunnerPromptDTO, '_id' | 'createdAt' | 'updatedAt'>;
export type PromptTemplateFormState = Omit<
  AIRunnerPromptTemplateDTO,
  '_id' | 'createdAt' | 'updatedAt'
>;
export type WorkspaceFormState = Omit<AIRunnerWorkspaceDTO, '_id' | 'createdAt' | 'updatedAt'>;

export type ScheduleFormState = Omit<
  AIRunnerScheduleDTO,
  '_id' | 'createdAt' | 'updatedAt' | 'lastRunId' | 'lastRunStatus' | 'lastRunAt' | 'nextRunTime'
>;

export type AutoflowItemDraft = Omit<
  AIRunnerAutoflowItemDTO,
  '_id' | 'status' | 'runId' | 'lastError' | 'startedAt' | 'finishedAt'
>;

export type IconPresetKey =
  | 'bot'
  | 'zap'
  | 'terminal'
  | 'calendar'
  | 'history'
  | 'folder'
  | 'settings'
  | 'sparkles';

export type ScheduleBuilderMode = 'every' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'advanced';
