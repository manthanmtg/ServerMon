'use client';

import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Paperclip,
  Pencil,
  Play,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';
import { useRunnerMobile } from '../useRunnerMobile';
import type {
  AIRunnerAutoflowDTO,
  AIRunnerProfileDTO,
  AIRunnerPromptDTO,
  AIRunnerPromptTemplateDTO,
  AIRunnerWorkspaceDTO,
} from '../types';
import type { AutoflowItemDraft } from '../types';
import { formatMemory } from '../utils';

interface AutoFlowViewProps {
  editingStepIndex: number | null;
  setEditingStepIndex: (index: number | null) => void;
  autoflowName: string;
  setAutoflowName: (name: string) => void;
  autoflowMode: 'sequential' | 'parallel';
  setAutoflowMode: (mode: 'sequential' | 'parallel') => void;
  autoflowDraft: AutoflowItemDraft;
  setAutoflowDraft: React.Dispatch<React.SetStateAction<AutoflowItemDraft>>;
  profiles: AIRunnerProfileDTO[];
  profileMap: Record<string, AIRunnerProfileDTO>;
  workspaces: AIRunnerWorkspaceDTO[];
  workspaceMap: Record<string, AIRunnerWorkspaceDTO>;
  prompts: AIRunnerPromptDTO[];
  promptTemplates: AIRunnerPromptTemplateDTO[];
  autoflowDraftLoopCount: number;
  setAutoflowDraftLoopCount: (loopCount: number) => void;
  autoflowContinueOnFailure: boolean;
  setAutoflowContinueOnFailure: (continueOnFailure: boolean) => void;
  autoflowItems: AutoflowItemDraft[];
  setAutoflowItems: React.Dispatch<React.SetStateAction<AutoflowItemDraft[]>>;
  uploadAutoflowAttachments: (fileList: FileList | null) => Promise<void>;
  removeAutoflowAttachment: (index: number) => void;
  addAutoflowItem: (replaceStepIndex?: number | null) => boolean;
  submitAutoflow: (startImmediately?: boolean) => Promise<void>;
  isActionPending: (key: string) => boolean;
  runExclusiveAction: (key: string, action: () => Promise<void>) => Promise<void>;
  hasAutoflowDraftPrompt: boolean;
  editingAutoflowId: string | null;
  autoflowShouldStart: boolean;
  setAutoflowShouldStart: (startImmediately: boolean) => void;
  clearAutoflowEdit: () => void;
  applyPromptTemplate: (template: string, current: string) => string;
  acceptAttachmentDrag: (event: React.DragEvent<HTMLElement>) => void;
  getDroppedAttachmentFiles: (event: React.DragEvent<HTMLElement>) => FileList | null;
}

export function getEnabledRunnerOptions({
  profiles,
  workspaces,
}: {
  profiles: AIRunnerProfileDTO[];
  workspaces: AIRunnerWorkspaceDTO[];
}) {
  return {
    enabledProfiles: profiles.filter((profile) => profile.enabled),
    enabledWorkspaces: workspaces.filter((workspace) => workspace.enabled),
  };
}

export function getAutoflowCompletionCounts(autoflows: AIRunnerAutoflowDTO[]) {
  return autoflows.reduce<Record<string, number>>((counts, autoflow) => {
    counts[autoflow._id] = autoflow.items.reduce(
      (total, item) => total + (item.status === 'completed' ? 1 : 0),
      0
    );
    return counts;
  }, {});
}

export function AutoFlowView({
  editingStepIndex,
  setEditingStepIndex,
  autoflowName,
  setAutoflowName,
  autoflowMode,
  setAutoflowMode,
  autoflowDraft,
  setAutoflowDraft,
  profiles,
  profileMap,
  workspaces,
  workspaceMap,
  prompts,
  promptTemplates,
  autoflowDraftLoopCount,
  setAutoflowDraftLoopCount,
  autoflowContinueOnFailure,
  setAutoflowContinueOnFailure,
  autoflowItems,
  setAutoflowItems,
  uploadAutoflowAttachments,
  removeAutoflowAttachment,
  addAutoflowItem,
  submitAutoflow,
  isActionPending,
  runExclusiveAction,
  hasAutoflowDraftPrompt,
  editingAutoflowId,
  autoflowShouldStart,
  setAutoflowShouldStart,
  clearAutoflowEdit,
  applyPromptTemplate,
  acceptAttachmentDrag,
  getDroppedAttachmentFiles,
}: AutoFlowViewProps) {
  const { enabledProfiles, enabledWorkspaces } = useMemo(
    () => getEnabledRunnerOptions({ profiles, workspaces }),
    [profiles, workspaces]
  );
  const mobile = useRunnerMobile();
  const [addingStep, setAddingStep] = useState(false);
  const isEditingExistingAutoflow = Boolean(editingAutoflowId);
  const isSequentialMode = autoflowMode === 'sequential';

  const submitButtonLabel = autoflowShouldStart ? 'Start AutoFlow' : 'Save as draft';
  const addStepButtonLabel = editingStepIndex === null ? 'Add Step' : 'Update Step';
  const updateLoopCount = (value: string) => {
    const numericValue = Number(value);
    const finiteValue = Number.isFinite(numericValue) ? numericValue : 1;
    setAutoflowDraftLoopCount(Math.min(Math.max(finiteValue, 1), 100));
  };

  const resetDraftToBlankStep = () => {
    setAutoflowDraft((current) => ({
      ...current,
      name: '',
      promptId: undefined,
      promptContent: '',
      attachments: [],
    }));
  };

  const clearStepEdit = () => {
    setEditingStepIndex(null);
    resetDraftToBlankStep();
  };

  const commitStep = () => {
    if (addAutoflowItem(editingStepIndex)) setAddingStep(false);
  };
  const editorOpen = addingStep || editingStepIndex !== null;
  const submitDisabled = (autoflowItems.length === 0 && !hasAutoflowDraftPrompt) || editorOpen;
  const pending = isActionPending('autoflow:submit');
  const runFlow = (start: boolean) =>
    void runExclusiveAction('autoflow:submit', () => submitAutoflow(start));

  const fields = (
    <div className="grid gap-4 lg:grid-cols-[minmax(160px,1.45fr)_minmax(160px,1fr)_112px]">
      <Input
        label="Step Name"
        value={autoflowDraft.name}
        onChange={(event) =>
          setAutoflowDraft((current) => ({
            ...current,
            name: event.target.value,
          }))
        }
        placeholder="Patch tests"
      />
      <label className="space-y-1.5">
        <span className="block text-sm font-medium">Profile</span>
        <select
          value={autoflowDraft.agentProfileId}
          onChange={(event) => {
            const profile = profileMap[event.target.value];
            setAutoflowDraft((current) => ({
              ...current,
              agentProfileId: event.target.value,
              timeout: profile?.defaultTimeout ?? current.timeout,
            }));
          }}
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/40"
        >
          <option value="">Select profile</option>
          {enabledProfiles.map((profile) => (
            <option key={profile._id} value={profile._id}>
              {profile.name}
            </option>
          ))}
        </select>
      </label>
      <Input
        label="Timeout"
        type="number"
        value={autoflowDraft.timeout}
        onChange={(event) =>
          setAutoflowDraft((current) => ({
            ...current,
            timeout: Number(event.target.value) || 1,
          }))
        }
        min={1}
      />
    </div>
  );
  const workspace = (
    <div className="grid gap-4 md:grid-cols-[240px_1fr]">
      <label className="space-y-1.5">
        <span className="block text-sm font-medium">Workspace</span>
        <select
          value={autoflowDraft.workspaceId ?? ''}
          onChange={(event) => {
            const workspace = workspaceMap[event.target.value];
            setAutoflowDraft((current) => ({
              ...current,
              workspaceId: event.target.value || undefined,
              workingDirectory: workspace?.path ?? current.workingDirectory,
            }));
          }}
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/40"
        >
          <option value="">Custom path</option>
          {enabledWorkspaces.map((workspace) => (
            <option key={workspace._id} value={workspace._id}>
              {workspace.name}
            </option>
          ))}
        </select>
      </label>
      <div className="space-y-1.5">
        <label htmlFor="autoflow-workspace-path" className="block text-sm font-medium">
          Workspace path
        </label>
        <input
          id="autoflow-workspace-path"
          list="runner-directories"
          value={autoflowDraft.workingDirectory}
          onChange={(event) =>
            setAutoflowDraft((current) => ({
              ...current,
              workspaceId:
                workspaces.find(
                  (workspace: AIRunnerWorkspaceDTO) => workspace.path === event.target.value
                )?._id ?? undefined,
              workingDirectory: event.target.value,
            }))
          }
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/40"
        />
      </div>
    </div>
  );
  const prompt = (
    <div className="space-y-1.5">
      <div className="flex flex-col gap-2 text-sm font-medium lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
        <span>Prompt</span>
        {prompts.length > 0 || promptTemplates.length > 0 ? (
          <div className="flex gap-2 lg:flex-wrap lg:justify-end">
            {prompts.length > 0 ? (
              <select
                aria-label="Load saved prompt into AutoFlow step"
                onChange={(event) => {
                  const prompt = prompts.find((item) => item._id === event.target.value);
                  if (!prompt) return;
                  setAutoflowDraft((current) => ({
                    ...current,
                    name: current.name.trim() ? current.name : prompt.name,
                    promptId: prompt._id,
                    promptContent: prompt.content,
                    promptType: prompt.type,
                    attachments: [],
                  }));
                  event.target.value = '';
                }}
                className="min-h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-xs outline-none focus:ring-2 focus:ring-ring/40 lg:flex-none lg:max-w-full"
              >
                <option value="">Load saved prompt...</option>
                {prompts.map((prompt) => (
                  <option key={prompt._id} value={prompt._id}>
                    {prompt.name}
                  </option>
                ))}
              </select>
            ) : null}
            {promptTemplates.length > 0 ? (
              <select
                aria-label="Load prompt template into AutoFlow step"
                onChange={(event) => {
                  const template = promptTemplates.find((item) => item._id === event.target.value);
                  if (!template) return;
                  setAutoflowDraft((current) => ({
                    ...current,
                    promptId: undefined,
                    promptContent: applyPromptTemplate(
                      template.content,
                      current.promptContent ?? ''
                    ),
                  }));
                  event.target.value = '';
                }}
                className="min-h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-xs outline-none focus:ring-2 focus:ring-ring/40 lg:flex-none lg:max-w-full"
              >
                <option value="">Load template...</option>
                {promptTemplates.map((template) => (
                  <option key={template._id} value={template._id}>
                    {template.name}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        ) : null}
      </div>
      <textarea
        aria-label="Prompt"
        placeholder="What should the agent do?"
        value={autoflowDraft.promptContent ?? ''}
        onChange={(event) =>
          setAutoflowDraft((current) => ({
            ...current,
            promptId: undefined,
            promptContent: event.target.value,
          }))
        }
        className="min-h-24 w-full lg:min-h-40 rounded-xl border border-input bg-background px-3 py-3 text-sm outline-none focus:ring-2 focus:ring-ring/40"
      />
    </div>
  );
  const attachments = (
    <div
      role="region"
      aria-label="Ad-hoc prompt attachments"
      onDragEnter={acceptAttachmentDrag}
      onDragOver={acceptAttachmentDrag}
      onDrop={(event) => {
        void uploadAutoflowAttachments(getDroppedAttachmentFiles(event));
      }}
      className="space-y-3 rounded-xl border border-dashed border-border/70 bg-background/70 p-3.5 transition-colors hover:border-primary/50"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Step files & images</p>
          <p className="text-xs text-muted-foreground">
            Uploaded to temp storage and passed to this step by path. Drop files here or use upload.
          </p>
        </div>
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-input bg-background px-3 text-xs font-medium transition-colors hover:bg-accent/50">
          <Upload className="h-4 w-4" />
          Upload
          <input
            type="file"
            multiple
            className="sr-only"
            onChange={(event) => {
              void uploadAutoflowAttachments(event.target.files);
              event.target.value = '';
            }}
          />
        </label>
      </div>
      {(autoflowDraft.attachments ?? []).length > 0 ? (
        <div className="space-y-2">
          {(autoflowDraft.attachments ?? []).map((attachment, index) => (
            <div
              key={`${attachment.path}-${index}`}
              className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-card px-3 py-2 text-xs"
            >
              <span className="min-w-0 truncate">
                {attachment.name}
                <span className="ml-2 text-muted-foreground">{formatMemory(attachment.size)}</span>
              </span>
              <Button
                aria-label={`Remove ${attachment.name}`}
                size="sm"
                variant="ghost"
                onClick={() => removeAutoflowAttachment(index)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
  const extras = (
    <>
      {isSequentialMode ? (
        <div className="grid gap-2 md:grid-cols-[112px_1fr] md:items-end">
          <Input
            label="Loop times"
            type="number"
            value={autoflowDraftLoopCount}
            onChange={(event) => updateLoopCount(event.target.value)}
            min={1}
            max={100}
          />
          <p className="pb-2 text-xs text-muted-foreground">
            Sequential only. Repeated steps are named with Loop 1, Loop 2, and so on.
          </p>
        </div>
      ) : null}
    </>
  );
  const stepControls = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {editingStepIndex === null ? null : (
        <Button variant="outline" size="sm" onClick={clearStepEdit}>
          Cancel step edit
        </Button>
      )}
      <Button variant="outline" className="min-h-11" onClick={commitStep}>
        <Plus className="h-4 w-4" />
        {addStepButtonLabel}
      </Button>
    </div>
  );
  const composer = mobile ? (
    <div className="min-w-0 space-y-2">
      {prompt}
      <details className="group rounded-xl border border-border/60 bg-muted/25">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-sm font-medium">
          <span className="min-w-0 flex-1">
            <span className="block">Step settings</span>
            <span className="block truncate text-xs text-muted-foreground">
              {profileMap[autoflowDraft.agentProfileId]?.name || 'Choose profile'} ·{' '}
              {workspaceMap[autoflowDraft.workspaceId ?? '']?.name || 'Workspace path'}
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          />
        </summary>
        <div className="space-y-3 px-3 pb-3">
          {fields}
          {workspace}
          {extras}
        </div>
      </details>
      <details
        open={(autoflowDraft.attachments ?? []).length > 0 || undefined}
        className="group rounded-xl border border-border/60 bg-muted/25"
      >
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium">
          <Paperclip aria-hidden="true" className="size-4 text-muted-foreground" />
          Files{autoflowDraft.attachments?.length ? ` (${autoflowDraft.attachments.length})` : ''}
        </summary>
        <div className="px-2 pb-2">{attachments}</div>
      </details>
    </div>
  ) : (
    <>
      {fields}
      {extras}
      {workspace}
      {prompt}
      {attachments}
    </>
  );

  return (
    <div id="runner-tab-autoflows" role="tabpanel" aria-labelledby="tab-autoflows">
      <Card className="max-lg:rounded-none max-lg:border-0 max-lg:bg-transparent max-lg:shadow-none">
        <CardContent className="space-y-3 max-lg:px-0 max-lg:pb-0 lg:space-y-5 lg:p-6">
          {isEditingExistingAutoflow ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-2.5 text-xs">
              <span className="font-medium">
                Editing existing flow{autoflowName.trim() ? `: ${autoflowName.trim()}` : ''}
              </span>
              <Button variant="outline" size="sm" onClick={clearAutoflowEdit} className="h-8">
                Create new AutoFlow
              </Button>
            </div>
          ) : null}

          <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-end gap-2 lg:grid-cols-[1fr_200px] lg:gap-4">
            <Input
              label={mobile ? 'Flow name' : 'AutoFlow Name'}
              value={autoflowName}
              onChange={(event) => setAutoflowName(event.target.value)}
              placeholder="Name your flow"
            />
            <label className="space-y-1.5">
              <span className="block text-sm font-medium">Run Mode</span>
              <select
                value={autoflowMode}
                onChange={(event) => setAutoflowMode(event.target.value as typeof autoflowMode)}
                className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/40"
              >
                <option value="sequential">Sequential</option>
                <option value="parallel">Parallel</option>
              </select>
            </label>
          </div>

          {mobile && autoflowItems.length > 0 ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  {autoflowItems.length} {autoflowItems.length === 1 ? 'step' : 'steps'}
                </h3>
                <Button variant="outline" className="min-h-11" onClick={() => setAddingStep(true)}>
                  <Plus className="size-4" aria-hidden="true" /> Add step
                </Button>
              </div>
              <Dialog
                open={editorOpen}
                onOpenChange={(open) => {
                  if (!open) {
                    setAddingStep(false);
                    clearStepEdit();
                  }
                }}
                title={editingStepIndex === null ? 'Add step' : `Edit step ${editingStepIndex + 1}`}
                className="p-0"
                size="viewport"
                contentClassName="pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
                footer={
                  <Button className="min-h-11" onClick={commitStep}>
                    {editingStepIndex === null ? 'Add step' : 'Save step'}
                  </Button>
                }
              >
                {composer}
              </Dialog>
            </>
          ) : (
            <div className="space-y-3 rounded-2xl border border-border/70 bg-card p-3 lg:space-y-4 lg:p-5">
              {composer}
              {stepControls}
            </div>
          )}

          {autoflowItems.length > 0 ? (
            <div className="space-y-2">
              {autoflowItems.map((item, index) => (
                <div
                  key={`${item.name}-${index}`}
                  className="flex flex-col gap-3 rounded-xl border border-border/60 bg-background/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold wrap-anywhere">
                      {index + 1}. {item.name}
                    </p>
                    <p className="mt-0.5 text-xs wrap-anywhere text-muted-foreground">
                      {profileMap[item.agentProfileId]?.name || 'Unknown profile'} ·{' '}
                      {item.workspaceId
                        ? workspaceMap[item.workspaceId]?.name || item.workingDirectory
                        : item.workingDirectory}
                    </p>
                    {(item.attachments ?? []).length > 0 ? (
                      <Badge variant="outline" className="mt-1.5 text-[10px]">
                        {(item.attachments ?? []).length} files
                      </Badge>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-1.5 [&>button]:min-h-11 lg:[&>button]:min-h-8">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingStepIndex(index);
                        setAutoflowDraftLoopCount(1);
                        setAutoflowDraft({
                          ...autoflowDraft,
                          name: item.name,
                          promptId: item.promptId,
                          promptContent: item.promptContent ?? '',
                          promptType: item.promptType,
                          attachments: item.attachments ?? [],
                          agentProfileId: item.agentProfileId,
                          workspaceId: item.workspaceId,
                          workingDirectory: item.workingDirectory,
                          timeout: item.timeout,
                        });
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Move step ${index + 1} up`}
                      className="min-h-11 min-w-11 lg:min-h-8"
                      disabled={index === 0 || editorOpen}
                      onClick={() => {
                        if (editingStepIndex !== null) return;
                        setAutoflowItems((current) => {
                          if (index === 0) return current;
                          const next = [...current];
                          [next[index - 1], next[index]] = [next[index], next[index - 1]];
                          return next;
                        });
                      }}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Move step ${index + 1} down`}
                      className="min-h-11 min-w-11 lg:min-h-8"
                      disabled={index === autoflowItems.length - 1 || editorOpen}
                      onClick={() => {
                        if (editingStepIndex !== null) return;
                        setAutoflowItems((current) => {
                          if (index >= current.length - 1) return current;
                          const next = [...current];
                          [next[index + 1], next[index]] = [next[index], next[index + 1]];
                          return next;
                        });
                      }}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setAutoflowItems((current) => {
                          const next = current.filter((_, itemIndex) => itemIndex !== index);
                          if (editingStepIndex === null) return next;
                          if (editingStepIndex === index) {
                            setEditingStepIndex(null);
                            resetDraftToBlankStep();
                            return next;
                          }
                          if (editingStepIndex > index) {
                            setEditingStepIndex(editingStepIndex - 1);
                          }
                          return next;
                        });
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : mobile ? null : (
            <div className="rounded-xl border border-dashed border-border/70 px-4 py-5 text-center text-xs text-muted-foreground">
              Start the current draft as a one-step AutoFlow, or click Add Step to queue multiple
              steps.
            </div>
          )}

          {editingStepIndex !== null ? (
            <p className="text-xs text-muted-foreground">
              Editing step {editingStepIndex + 1}. Update the step or cancel step edit before
              submitting.
            </p>
          ) : null}

          {mobile ? (
            <>
              <label className="flex min-h-11 items-center gap-2 px-1 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={autoflowContinueOnFailure}
                  onChange={(event) => setAutoflowContinueOnFailure(event.target.checked)}
                />
                Continue after a failed step
              </label>
              <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 pt-1">
                <Button
                  variant="outline"
                  className="min-h-11"
                  disabled={submitDisabled || pending}
                  onClick={() => runFlow(false)}
                >
                  Save draft
                </Button>
                <Button
                  className={cn('min-h-11', submitDisabled && 'opacity-65')}
                  disabled={submitDisabled || pending}
                  loading={pending}
                  onClick={() => runFlow(true)}
                >
                  <Play aria-hidden="true" className="size-4" /> Start AutoFlow
                </Button>
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-4 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-5">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={autoflowContinueOnFailure}
                    onChange={(event) => setAutoflowContinueOnFailure(event.target.checked)}
                  />
                  Continue after failed step
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={autoflowShouldStart}
                    onChange={(event) => setAutoflowShouldStart(event.target.checked)}
                  />
                  Start this flow now
                </label>
              </div>
              <Button
                size="lg"
                disabled={
                  (autoflowItems.length === 0 && !hasAutoflowDraftPrompt) ||
                  editingStepIndex !== null
                }
                onClick={() =>
                  void runExclusiveAction('autoflow:submit', async () => submitAutoflow())
                }
                loading={isActionPending('autoflow:submit')}
                className="w-full sm:w-auto"
              >
                <Play className="h-4 w-4" />
                {submitButtonLabel}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
