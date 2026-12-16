import { MAX_PROMPT_LENGTH, resolveTemplate } from '../promptTemplate';
import type {
  AutoflowItemDraft,
  AIRunnerPromptDTO,
  AIRunnerProfileDTO,
  AIRunnerWorkspaceDTO,
} from './types';

export const MAX_STEPS = 100;
export type ComposerStep = AutoflowItemDraft & {
  source: 'custom' | 'saved' | 'template';
  repeat: number;
  advanced: boolean;
};

type Target = Pick<ComposerStep, 'agentProfileId' | 'workspaceId' | 'workingDirectory' | 'timeout'>;

export function newStep(previous?: Target): ComposerStep {
  return {
    source: 'custom',
    name: '',
    promptContent: '',
    promptType: 'inline',
    attachments: [],
    agentProfileId: previous?.agentProfileId ?? '',
    workspaceId: previous?.workspaceId,
    workingDirectory: previous?.workingDirectory ?? '',
    timeout: previous?.timeout ?? 30,
    repeat: 1,
    advanced: false,
  };
}

export function restoreStep(item: AutoflowItemDraft): ComposerStep {
  return {
    ...newStep(item),
    name: item.name,
    attachments: item.attachments,
    source: item.promptId ? 'saved' : item.template ? 'template' : 'custom',
    promptId: item.promptId,
    template: item.template,
    promptContent: item.promptId || item.template ? '' : item.promptContent,
    promptType: item.promptId ? 'inline' : item.promptType,
  };
}

const targetKey = 'ai-runner.autoflow.target';
export function rememberTarget(step: Target) {
  try {
    localStorage.setItem(
      targetKey,
      JSON.stringify({ profile: step.agentProfileId, workspace: step.workspaceId })
    );
  } catch {
    // Storage is optional in private browsing.
  }
}
export function preferredTarget(): { profile?: string; workspace?: string } {
  try {
    return JSON.parse(localStorage.getItem(targetKey) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

export function prepareStep(
  step: ComposerStep,
  prompts: AIRunnerPromptDTO[],
  profiles: AIRunnerProfileDTO[],
  workspaces: AIRunnerWorkspaceDTO[],
  sequential: boolean
) {
  const saved = step.source === 'saved' ? prompts.find((p) => p._id === step.promptId) : undefined;
  const template = step.source === 'template' ? step.template : undefined;
  const resolved = template && resolveTemplate(template);
  const content = step.source === 'custom' ? step.promptContent : resolved?.text;
  const name = (
    step.name.trim() ||
    saved?.name ||
    template?.name ||
    content?.trim().split('\n')[0].slice(0, 64) ||
    ''
  ).slice(0, 160);
  const count = sequential ? step.repeat : 1;
  const needsInput =
    (step.source === 'saved' && !step.promptId) ||
    (step.source === 'template' && (!template || Boolean(resolved?.missing.length))) ||
    (step.source === 'custom' && !content?.trim());
  let error = '';
  if (step.source === 'saved' && !saved) error = 'Choose a saved prompt.';
  else if (step.source === 'template' && !template) error = 'Choose a template.';
  else if (resolved?.missing.length) error = 'Fill in the required template fields.';
  else if (content === null || (content && content.length > MAX_PROMPT_LENGTH))
    error = 'Prompt exceeds 100,000 characters.';
  else if (!saved && !content?.trim()) error = 'Enter a prompt.';
  else if (!profiles.some((p) => p._id === step.agentProfileId && p.enabled))
    error = 'Choose an enabled profile.';
  else if (
    !step.workingDirectory.trim() ||
    (step.workspaceId && !workspaces.some((w) => w._id === step.workspaceId && w.enabled))
  )
    error = 'Choose a workspace or enter a custom path.';
  else if (!Number.isInteger(step.timeout) || step.timeout < 1 || step.timeout > 1440)
    error = 'Timeout must be 1–1440 minutes.';
  else if (!Number.isInteger(count) || count < 1 || count > MAX_STEPS)
    error = 'Repeat must be 1–100.';
  const items: AutoflowItemDraft[] = error
    ? []
    : Array.from({ length: count }, (_, index) => {
        const suffix = count > 1 ? ` - Loop ${index + 1}` : '';
        return {
          name: name.slice(0, 160 - suffix.length) + suffix,
          promptId: saved?._id,
          promptContent: content ?? undefined,
          template,
          promptType: saved?.type ?? (template ? 'inline' : step.promptType),
          attachments: step.attachments,
          agentProfileId: step.agentProfileId,
          workspaceId: step.workspaceId,
          workingDirectory: step.workingDirectory,
          timeout: step.timeout,
        };
      });
  return { name, error, needsInput, items, resolved, count };
}
