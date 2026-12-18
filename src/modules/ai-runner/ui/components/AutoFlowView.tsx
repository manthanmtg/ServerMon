'use client';

import { useMemo } from 'react';
import { ArrowDown, ArrowUp, Copy, Play, Plus, X } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { MAX_STEPS, newStep, prepareStep, type ComposerStep } from '../autoflow';
import type {
  AIRunnerAutoflowDTO,
  AIRunnerProfileDTO,
  AIRunnerWorkspaceDTO,
  AIRunnerPromptDTO,
  AIRunnerPromptTemplateDTO,
  AutoflowItemDraft,
} from '../types';
import { AutoFlowComposer, selectStyle } from './AutoFlowComposer';

interface AutoFlowViewProps {
  active: number;
  setActive: (index: number) => void;
  steps: ComposerStep[];
  setSteps: (steps: ComposerStep[]) => void;
  flowName: string;
  setFlowName: (value: string) => void;
  mode: 'sequential' | 'parallel';
  setMode: (value: 'sequential' | 'parallel') => void;
  continueOnFailure: boolean;
  setContinueOnFailure: (value: boolean) => void;
  profiles: AIRunnerProfileDTO[];
  workspaces: AIRunnerWorkspaceDTO[];
  prompts: AIRunnerPromptDTO[];
  templates: AIRunnerPromptTemplateDTO[];
  upload: (files: FileList | null) => void;
  submit: (start: boolean, items: AutoflowItemDraft[]) => void;
  pending: boolean;
  uploading: boolean;
  editing: boolean;
  cancel: () => void;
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

export function AutoFlowView(props: AutoFlowViewProps) {
  const {
    active,
    setActive,
    steps,
    setSteps,
    flowName,
    setFlowName,
    mode,
    setMode,
    continueOnFailure,
    setContinueOnFailure,
    profiles,
    workspaces,
    prompts,
    templates,
    upload,
    submit,
    pending,
    uploading,
    editing,
    cancel,
  } = props;
  const { enabledProfiles, enabledWorkspaces } = useMemo(
    () => getEnabledRunnerOptions({ profiles, workspaces }),
    [profiles, workspaces]
  );
  const multi = steps.length > 1;
  const sequential = mode === 'sequential';
  const prepared = useMemo(
    () =>
      steps.map((step) =>
        prepareStep(step, prompts, enabledProfiles, enabledWorkspaces, sequential)
      ),
    [steps, prompts, enabledProfiles, enabledWorkspaces, sequential]
  );
  const count = prepared.reduce((sum, step) => sum + step.count, 0);
  const busy = pending || uploading;
  const valid = !busy && count <= MAX_STEPS && prepared.every((p) => !p.error);
  const canAdd = valid && count < MAX_STEPS;
  const run = (start: boolean) => {
    if (valid)
      submit(
        start,
        prepared.flatMap((step) => step.items)
      );
  };
  const add = () => {
    if (!canAdd) return;
    setSteps([...steps, newStep(steps[steps.length - 1])]);
    setActive(steps.length);
  };
  const move = (from: number, to: number) => {
    const next = [...steps];
    [next[from], next[to]] = [next[to], next[from]];
    setSteps(next);
    setActive(next.indexOf(steps[active]));
  };
  const remove = (index: number) => {
    const next = steps.filter((_, i) => i !== index);
    setSteps(next);
    setActive(index === active ? Math.min(index, next.length - 1) : next.indexOf(steps[active]));
    if (next.length === 1) setContinueOnFailure(false);
  };
  const duplicate = (index: number) => {
    const next = [...steps];
    next.splice(index + 1, 0, { ...steps[index] });
    setSteps(next);
    setActive(index + 1);
  };
  return (
    <Card
      id="runner-tab-autoflows"
      role="tabpanel"
      aria-labelledby="tab-autoflows"
      className="min-w-0 max-sm:border-0 max-sm:bg-transparent max-sm:shadow-none"
    >
      <fieldset
        disabled={busy}
        className="min-w-0 space-y-4 sm:p-5"
        onKeyDown={(event) => {
          if (
            event.key !== 'Enter' ||
            (!event.metaKey && !event.ctrlKey) ||
            event.nativeEvent.isComposing
          )
            return;
          event.preventDefault();
          if (event.repeat) return;
          if (event.shiftKey) add();
          else run(true);
        }}
      >
        {editing && (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 text-sm">
            <span className="truncate font-medium">Editing {flowName}</span>
            <Button variant="ghost" className="min-h-11 shrink-0" onClick={cancel}>
              Cancel edit
            </Button>
          </div>
        )}
        {(multi || count > 1) && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="mr-auto font-semibold">{count} steps</span>
            <select
              aria-label="Run mode"
              className={selectStyle}
              value={mode}
              onChange={(e) => {
                if (e.target.value === 'parallel') {
                  setSteps(steps.map((step) => ({ ...step, repeat: 1 })));
                  setMode('parallel');
                } else setMode('sequential');
              }}
            >
              <option value="sequential">Sequential</option>
              <option value="parallel">Parallel</option>
            </select>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={continueOnFailure}
                onChange={(e) => setContinueOnFailure(e.target.checked)}
              />
              Continue after failed step
            </label>
          </div>
        )}
        {steps.map((step, i) => {
          const open = i === active;
          const info = prepared[i];
          const profile = profiles.find((p) => p._id === step.agentProfileId);
          const workspace = workspaces.find((w) => w._id === step.workspaceId);
          return (
            <div
              key={i}
              className={cn(
                'min-w-0',
                multi && 'rounded-xl border border-border px-3 py-2',
                multi && open && 'border-primary/40'
              )}
            >
              {multi && (
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setActive(i)}
                    aria-expanded={open}
                    aria-label={`Edit step ${i + 1}`}
                    className="flex min-h-11 min-w-0 flex-1 basis-44 cursor-pointer items-center gap-3 rounded-lg text-left focus-visible:outline-ring"
                  >
                    <span
                      className={cn(
                        'grid size-7 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold',
                        open && 'bg-primary/10 text-primary'
                      )}
                    >
                      {i + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {info.name || `Step ${i + 1}`}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {step.source} · {profile?.name} · {workspace?.name || step.workingDirectory}
                        {info.count > 1 ? ` × ${info.count}` : ''}
                      </span>
                    </span>
                  </button>
                  <div className="ml-auto flex">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-11"
                      aria-label={`Move step ${i + 1} up`}
                      disabled={i === 0}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUp className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-11"
                      aria-label={`Move step ${i + 1} down`}
                      disabled={i === steps.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDown className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-11"
                      aria-label={`Duplicate step ${i + 1}`}
                      disabled={count + info.count > MAX_STEPS}
                      onClick={() => duplicate(i)}
                    >
                      <Copy className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-11"
                      aria-label={`Remove step ${i + 1}`}
                      onClick={() => remove(i)}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </div>
              )}
              {open && (
                <div className={multi ? 'py-2' : ''}>
                  <AutoFlowComposer
                    step={step}
                    prepared={info}
                    update={(patch) => {
                      if (!multi && !sequential && patch.repeat && patch.repeat > 1)
                        setMode('sequential');
                      setSteps(
                        steps.map((item, index) => (index === i ? { ...step, ...patch } : item))
                      );
                    }}
                    profiles={enabledProfiles}
                    workspaces={enabledWorkspaces}
                    prompts={prompts}
                    templates={templates}
                    flowName={flowName}
                    setFlowName={setFlowName}
                    sequential={sequential || !multi}
                    upload={upload}
                    uploading={uploading}
                  />
                </div>
              )}
              {info.error && (!open || !info.needsInput) && (
                <p role="alert" className="mt-2 text-sm text-destructive">
                  {info.error}
                </p>
              )}
            </div>
          );
        })}
        {count > MAX_STEPS && (
          <p role="alert" className="text-sm text-destructive">
            AutoFlows support up to {MAX_STEPS} steps including repeats.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-3 max-lg:sticky max-lg:bottom-[calc(3.5rem+max(0.25rem,env(safe-area-inset-bottom)))] max-lg:z-10 max-lg:bg-card max-lg:pb-2 max-sm:bg-background">
          <Button
            variant="ghost"
            className="mr-auto h-11 px-2"
            aria-keyshortcuts="Control+Shift+Enter Meta+Shift+Enter"
            disabled={!canAdd}
            onClick={add}
          >
            <Plus className="size-4" />
            Add step
          </Button>
          <Button
            variant="outline"
            className="h-11 px-3"
            disabled={!valid}
            onClick={() => run(false)}
          >
            {editing ? 'Save changes' : 'Save draft'}
          </Button>
          <Button
            className="h-11 px-4 max-sm:flex-1 max-sm:whitespace-nowrap"
            disabled={!valid}
            loading={pending}
            onClick={() => run(true)}
            aria-keyshortcuts="Control+Enter Meta+Enter"
          >
            <Play className="size-4" />
            {count > 1 ? `Run ${count} steps` : 'Run now'}
          </Button>
        </div>
      </fieldset>
    </Card>
  );
}
