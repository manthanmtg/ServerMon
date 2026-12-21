'use client';

import { useMemo, useState } from 'react';
import { Bot, ChevronDown, Folder, Paperclip, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { ComposerStep, prepareStep } from '../autoflow';
import type {
  AIRunnerProfileDTO,
  AIRunnerWorkspaceDTO,
  AIRunnerPromptDTO,
  AIRunnerPromptTemplateDTO,
} from '../types';
import { acceptAttachmentDrag, getDroppedAttachmentFiles, formatMemory } from '../utils';

const modes = [
  ['custom', 'Custom prompt'],
  ['saved', 'Saved prompt'],
  ['template', 'Prompt template'],
] as const;
export const selectStyle =
  'min-h-11 min-w-0 rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const textareaStyle =
  'block w-full resize-y rounded-xl border border-input bg-background px-4 py-3 text-base leading-relaxed outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-ring/20 sm:text-sm [field-sizing:content] max-h-96';

interface ComposerProps {
  step: ComposerStep;
  update: (patch: Partial<ComposerStep>) => void;
  prepared: ReturnType<typeof prepareStep>;
  profiles: AIRunnerProfileDTO[];
  workspaces: AIRunnerWorkspaceDTO[];
  prompts: AIRunnerPromptDTO[];
  templates: AIRunnerPromptTemplateDTO[];
  flowName: string;
  setFlowName: (name: string) => void;
  sequential: boolean;
  upload: (files: FileList | null) => void;
  uploading: boolean;
}

function SavedSelector({
  step,
  update,
  prompts,
}: Pick<ComposerProps, 'step' | 'update' | 'prompts'>) {
  const [filter, setFilter] = useState<string | null>(null);
  const matches = useMemo(
    () =>
      prompts.filter(
        (p) =>
          p._id === step.promptId ||
          !filter ||
          [p.name, ...p.tags].join(' ').toLowerCase().includes(filter.toLowerCase())
      ),
    [prompts, step.promptId, filter]
  );
  return (
    <div className="space-y-2">
      {filter !== null && (
        <Input
          autoFocus
          aria-label="Search saved prompts"
          placeholder="Search by name or tag"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div className="flex gap-2">
        <select
          aria-label="Select saved prompt"
          className={cn(selectStyle, 'flex-1')}
          value={step.promptId ?? ''}
          onChange={(e) => {
            update({ promptId: e.target.value || undefined });
            setFilter(null);
          }}
        >
          <option value="">
            {!prompts.length
              ? 'No saved prompts yet'
              : !matches.length
                ? 'No matches'
                : 'Select saved prompt'}
          </option>
          {matches.map((p) => (
            <option key={p._id} value={p._id}>
              {p.name}
            </option>
          ))}
        </select>
        {prompts.length > 1 && (
          <Button
            variant="outline"
            size="icon"
            className="size-11"
            aria-label={filter === null ? 'Search saved prompts' : 'Close search'}
            onClick={() => setFilter(filter === null ? '' : null)}
          >
            {filter === null ? <Search className="size-4" /> : <X className="size-4" />}
          </Button>
        )}
      </div>
      {!prompts.length && (
        <p className="text-sm text-muted-foreground">
          Create a prompt in Saved Prompts to use it here.
        </p>
      )}
    </div>
  );
}

function TemplateFields({
  step,
  update,
  templates,
  prepared,
}: Pick<ComposerProps, 'step' | 'update' | 'templates' | 'prepared'>) {
  const { template } = step;
  const { resolved } = prepared;
  const current = templates.find((t) => t._id === template?.id);
  const snapshot =
    template &&
    (!current || current.content !== template.content || current.name !== template.name);
  return (
    <div className="space-y-3">
      <select
        className={cn(selectStyle, 'w-full')}
        aria-label="Select template"
        value={snapshot ? 'snapshot' : (template?.id ?? '')}
        onChange={(e) => {
          const selected = templates.find((t) => t._id === e.target.value);
          update({
            template: selected
              ? { id: selected._id, name: selected.name, content: selected.content, variables: {} }
              : undefined,
          });
        }}
      >
        <option value="">Select template</option>
        {snapshot && <option value="snapshot">{template.name} (saved version)</option>}
        {templates.map((t) => (
          <option key={t._id} value={t._id}>
            {t.name}
          </option>
        ))}
      </select>
      {!templates.length && !template && (
        <p className="text-sm text-muted-foreground">
          Add a template in Settings → Prompt Templates.
        </p>
      )}
      {template && resolved && (
        <>
          {resolved.fields.map((field) => {
            const value = template.variables[field] ?? '';
            const label = field.replaceAll('_', ' ').toLowerCase();
            const token = `<${field}>`;
            return (
              <label key={field} className="block space-y-1.5">
                <span className="flex flex-wrap items-center justify-between gap-1 text-sm font-medium">
                  <span className="break-all">
                    {label.charAt(0).toUpperCase() + label.slice(1)}
                  </span>
                  <span className="break-all text-xs text-muted-foreground">
                    {!value.trim() && 'Required · '}
                    <code>{token}</code>
                  </span>
                </span>
                <textarea
                  rows={2}
                  required
                  aria-label={token}
                  className={cn(textareaStyle, 'min-h-20')}
                  value={value}
                  onChange={(e) =>
                    update({
                      template: {
                        ...template,
                        variables: { ...template.variables, [field]: e.target.value },
                      },
                    })
                  }
                />
              </label>
            );
          })}
          {!resolved.missing.length && resolved.text !== null && (
            <details>
              <summary className="cursor-pointer py-3 text-sm font-medium text-muted-foreground">
                Preview resolved prompt
              </summary>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm wrap-anywhere">
                {resolved.text}
              </pre>
            </details>
          )}
        </>
      )}
    </div>
  );
}

export function AutoFlowComposer(props: ComposerProps) {
  const {
    step,
    update,
    prepared,
    profiles,
    workspaces,
    flowName,
    setFlowName,
    sequential,
    upload,
    uploading,
  } = props;
  const [dragging, setDragging] = useState(false);
  const attachments = step.attachments ?? [];
  return (
    <div
      role="region"
      aria-label="Ad-hoc prompt attachments"
      className={cn(
        'min-w-0 space-y-3 rounded-xl',
        dragging && 'ring-2 ring-primary ring-offset-4 ring-offset-card'
      )}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          acceptAttachmentDrag(e);
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (e.dataTransfer.files.length) {
          const files = getDroppedAttachmentFiles(e);
          if (!uploading) upload(files);
        }
      }}
    >
      <div
        role="group"
        aria-label="Prompt source"
        className="grid grid-cols-3 rounded-xl bg-muted p-1 sm:w-fit"
      >
        {modes.map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-pressed={step.source === value}
            className={cn(
              'min-h-11 cursor-pointer rounded-lg px-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring sm:px-4 sm:text-sm',
              step.source === value
                ? 'bg-card text-foreground shadow-sm ring-1 ring-border/50'
                : 'text-muted-foreground hover:text-foreground'
            )}
            onClick={() => update({ source: value })}
          >
            {label}
          </button>
        ))}
      </div>
      {step.source === 'custom' ? (
        <>
          {step.promptType === 'file-reference' && (
            <p className="text-sm font-medium">Prompt file path</p>
          )}
          <textarea
            aria-label="Prompt"
            autoFocus
            rows={4}
            className={cn(textareaStyle, 'min-h-32')}
            placeholder="What should the agent do?"
            value={step.promptContent ?? ''}
            onChange={(e) => update({ promptContent: e.target.value })}
          />
        </>
      ) : step.source === 'saved' ? (
        <SavedSelector {...props} />
      ) : (
        <TemplateFields {...props} />
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm font-medium hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
          <Paperclip className="size-4" />
          {uploading ? 'Uploading…' : 'Attach'}
          <input
            className="sr-only"
            type="file"
            multiple
            onChange={(e) => {
              upload(e.target.files);
              e.target.value = '';
            }}
          />
        </label>
        <div className="grid min-w-0 flex-1 basis-full grid-cols-2 gap-2 max-sm:order-2 sm:flex sm:basis-auto">
          <label className="relative block min-w-0 sm:max-w-64">
            <Bot
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <select
              aria-label="Profile"
              className={cn(
                selectStyle,
                'h-11 w-full appearance-none truncate pr-9 pl-9 text-base sm:text-sm'
              )}
              value={step.agentProfileId}
              onChange={(e) =>
                update({
                  agentProfileId: e.target.value,
                  timeout:
                    profiles.find((p) => p._id === e.target.value)?.defaultTimeout ?? step.timeout,
                })
              }
            >
              <option value="">Select profile</option>
              {profiles.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.name}
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
          </label>
          <label className="relative block min-w-0 sm:max-w-72">
            <Folder
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <select
              aria-label="Workspace"
              className={cn(
                selectStyle,
                'h-11 w-full appearance-none truncate pr-9 pl-9 text-base sm:text-sm'
              )}
              value={step.workspaceId ?? ''}
              onChange={(e) =>
                update({
                  workspaceId: e.target.value || undefined,
                  workingDirectory:
                    workspaces.find((w) => w._id === e.target.value)?.path ?? step.workingDirectory,
                })
              }
            >
              <option value="">Custom path</option>
              {step.workspaceId && !workspaces.some((w) => w._id === step.workspaceId) && (
                <option disabled value={step.workspaceId}>
                  Unavailable
                </option>
              )}
              {workspaces.map((w) => (
                <option key={w._id} value={w._id}>
                  {w.name}
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
          </label>
        </div>
        <Button
          className="ml-auto min-h-11 px-2 text-muted-foreground max-sm:order-1"
          variant="ghost"
          aria-expanded={step.advanced}
          onClick={() => update({ advanced: !step.advanced })}
        >
          <SlidersHorizontal className="size-4" />
          Advanced settings
          <ChevronDown className={cn('size-4', step.advanced && 'rotate-180')} />
        </Button>
      </div>
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {attachments.map((file, i) => (
            <Button
              variant="secondary"
              className="max-w-full min-h-11"
              key={file.path}
              aria-label={`Remove ${file.name}`}
              onClick={() => update({ attachments: attachments.filter((_, index) => index !== i) })}
            >
              <span className="truncate">{file.name}</span>
              <span className="text-xs">{formatMemory(file.size)}</span>
              <X className="size-4 shrink-0" />
            </Button>
          ))}
        </div>
      )}
      {(!step.workspaceId || step.advanced) && (
        <Input
          label="Workspace path"
          list="runner-directories"
          value={step.workingDirectory}
          maxLength={2000}
          onChange={(e) =>
            update({
              workspaceId: workspaces.find((w) => w.path === e.target.value)?._id,
              workingDirectory: e.target.value,
            })
          }
        />
      )}
      <div hidden={!step.advanced}>
        <div className="grid gap-3 rounded-xl bg-muted/40 p-3 sm:grid-cols-2">
          <Input
            label="Flow name"
            placeholder="Automatically generated"
            value={flowName}
            maxLength={160}
            onChange={(e) => setFlowName(e.target.value)}
          />
          <Input
            label="Step name"
            placeholder={prepared.name || 'Automatically generated'}
            value={step.name}
            maxLength={160}
            onChange={(e) => update({ name: e.target.value })}
          />
          <Input
            label="Timeout (minutes)"
            type="number"
            min={1}
            max={1440}
            value={step.timeout || ''}
            onChange={(e) => update({ timeout: Number(e.target.value) })}
          />
          {sequential && (
            <Input
              label="Loop times"
              type="number"
              min={1}
              max={100}
              value={step.repeat || ''}
              onChange={(e) => update({ repeat: Number(e.target.value) })}
            />
          )}
        </div>
      </div>
    </div>
  );
}
