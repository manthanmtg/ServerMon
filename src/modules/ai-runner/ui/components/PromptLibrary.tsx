'use client';

import React, { useMemo, useState } from 'react';
import { ChevronRight, MoreHorizontal, Play, Save, Search, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/input';
import { useRunnerMobile } from '../useRunnerMobile';
import type { AIRunnerPromptDTO } from '../../types';

interface PromptLibraryProps {
  prompts: AIRunnerPromptDTO[];
  selectedPromptId: string | null;
  setSelectedPromptId: (id: string | null) => void;
  onOpenCreateModal: () => void;
  onOpenInAutoflow: (id: string) => void;
  onSelectForEdit: (prompt: AIRunnerPromptDTO) => void;
  onDelete: (id: string) => Promise<void>;
  isActionPending: (key: string) => boolean;
}

export const PromptLibrary = React.memo(function PromptLibrary({
  prompts,
  selectedPromptId,
  setSelectedPromptId,
  onOpenCreateModal,
  onOpenInAutoflow,
  onSelectForEdit,
  onDelete,
  isActionPending,
}: PromptLibraryProps) {
  const mobile = useRunnerMobile();
  const [search, setSearch] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const preview = prompts.find((prompt) => prompt._id === previewId);
  const term = search.trim().toLocaleLowerCase();
  const matches = useMemo(
    () =>
      !mobile || !term
        ? prompts
        : prompts.filter((prompt) =>
            [prompt.name, ...prompt.tags].some((value) => value.toLocaleLowerCase().includes(term))
          ),
    [mobile, prompts, term]
  );

  function showPreview(id: string) {
    setSelectedPromptId(id);
    setPreviewId(id);
  }

  const previewDialog = (
    <Dialog
      open={Boolean(preview)}
      onOpenChange={(open) => {
        if (!open) setPreviewId(null);
      }}
      title={preview?.name ?? 'Prompt preview'}
      headerClassName="[&_h2]:wrap-anywhere"
      footer={
        preview && (
          <>
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => {
                setPreviewId(null);
                onSelectForEdit(preview);
              }}
            >
              Edit prompt
            </Button>
            <Button
              className="min-h-11"
              onClick={() => {
                setPreviewId(null);
                onOpenInAutoflow(preview._id);
              }}
            >
              <Play aria-hidden="true" className="size-4" /> Use in AutoFlow
            </Button>
          </>
        )
      }
    >
      {preview && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Badge variant="secondary">
              {preview.type === 'inline' ? 'Inline prompt' : 'File reference'}
            </Badge>
            {preview.tags.map((tag) => (
              <Badge key={tag} variant="outline">
                {tag}
              </Badge>
            ))}
          </div>
          <p className="rounded-xl border border-border bg-muted/30 p-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
            {preview.content}
          </p>
          {preview.attachments.length > 0 && (
            <ul aria-label="Attachments" className="space-y-1 text-sm text-muted-foreground">
              {preview.attachments.map((file, index) => (
                <li key={index} className="wrap-anywhere">
                  {file.name}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Dialog>
  );

  if (mobile) {
    return (
      <section aria-label="Prompt library" className="min-w-0 space-y-2">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 pb-1">
          <Input
            aria-label="Search saved prompts"
            placeholder="Name or tag"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            icon={<Search aria-hidden="true" className="size-4" />}
          />
          <Button className="min-h-11" onClick={onOpenCreateModal}>
            New prompt
          </Button>
        </div>
        {matches.map((prompt) => (
          <article
            key={prompt._id}
            className="min-w-0 rounded-2xl border border-border/70 bg-card shadow-sm"
          >
            <button
              type="button"
              onClick={() => showPreview(prompt._id)}
              className="flex min-h-20 w-full items-start gap-2 rounded-t-2xl px-3.5 py-3 text-left hover:bg-muted/25 focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="min-w-0 flex-1 space-y-1.5">
                <span className="block text-sm font-semibold wrap-anywhere">{prompt.name}</span>
                <span className="line-clamp-2 block text-xs leading-relaxed wrap-anywhere text-muted-foreground">
                  {prompt.content}
                </span>
                {(prompt.tags.length > 0 || prompt.attachments.length > 0) && (
                  <span className="flex flex-wrap items-center gap-1.5">
                    {prompt.tags.slice(0, 3).map((tag) => (
                      <Badge key={tag} className="max-w-full truncate" variant="outline">
                        {tag}
                      </Badge>
                    ))}
                    {prompt.attachments.length > 0 && (
                      <Badge variant="secondary">{prompt.attachments.length} files</Badge>
                    )}
                  </span>
                )}
              </span>
              <ChevronRight
                aria-hidden="true"
                className="mt-1 size-4 shrink-0 text-muted-foreground"
              />
            </button>
            <div className="flex items-center justify-between gap-2 border-t border-border/50 px-2 py-1">
              <Button
                variant="ghost"
                className="min-h-11 text-primary"
                onClick={() => onOpenInAutoflow(prompt._id)}
              >
                <Play aria-hidden="true" className="size-4" /> Use in AutoFlow
              </Button>
              <details className="relative">
                <summary
                  className="flex size-11 cursor-pointer list-none items-center justify-center rounded-xl hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                  aria-label={`Actions for ${prompt.name}`}
                >
                  <MoreHorizontal aria-hidden="true" className="size-5" />
                </summary>
                <div className="absolute right-0 z-10 grid w-40 rounded-xl border border-border bg-popover p-1 shadow-lg">
                  <Button
                    variant="ghost"
                    onClick={() => onSelectForEdit(prompt)}
                    className="min-h-11 justify-start"
                  >
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => void onDelete(prompt._id)}
                    loading={isActionPending(`prompt:delete:${prompt._id}`)}
                    className="min-h-11 justify-start text-destructive"
                  >
                    Delete
                  </Button>
                </div>
              </details>
            </div>
          </article>
        ))}
        {!matches.length && (
          <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            {term ? 'No prompts match your search.' : 'No prompts in the library yet.'}
          </p>
        )}
        {previewDialog}
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-3">
        <Button size="lg" onClick={onOpenCreateModal} className="shrink-0">
          <Save className="w-4 h-4" />
          Create Prompt
        </Button>
      </div>

      <div>
        <Card className="overflow-hidden border-border/60">
          <CardHeader className="border-b border-border/60">
            <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
              <div>
                <CardTitle className="text-lg tracking-tight">Library</CardTitle>
              </div>
              <Badge variant="outline">{prompts.length} saved</Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            {prompts.map((prompt) => (
              <div
                key={prompt._id}
                onClick={() => setSelectedPromptId(prompt._id)}
                className={cn(
                  'border-b border-border/60 px-4 py-3 transition-colors last:border-b-0 hover:bg-accent/20',
                  selectedPromptId === prompt._id && 'bg-primary/5'
                )}
              >
                <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,1.5fr)_minmax(0,0.8fr)_auto] lg:items-center">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold tracking-tight">{prompt.name}</h3>
                      <Badge variant="secondary">{prompt.type}</Badge>
                      {prompt.attachments.length > 0 ? (
                        <Badge variant="outline">{prompt.attachments.length} files</Badge>
                      ) : null}
                    </div>
                    <p className="line-clamp-2 text-xs text-muted-foreground whitespace-pre-wrap">
                      {prompt.content}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {prompt.tags.length > 0 ? (
                      prompt.tags.map((tag: string) => (
                        <Badge key={tag} variant="outline" className="text-[10px]">
                          {tag}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {prompt.content.length} chars
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 lg:justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(event) => {
                        event.stopPropagation();
                        showPreview(prompt._id);
                      }}
                    >
                      Preview
                    </Button>
                    <Button
                      size="sm"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenInAutoflow(prompt._id);
                      }}
                    >
                      <Play className="w-4 h-4" />
                      Run
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelectForEdit(prompt);
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={(event) => {
                        event.stopPropagation();
                        void onDelete(prompt._id);
                      }}
                      loading={isActionPending(`prompt:delete:${prompt._id}`)}
                    >
                      <Trash2 className="w-4 h-4" />
                      Delete
                    </Button>
                  </div>
                </div>
              </div>
            ))}
            {prompts.length === 0 && (
              <div className="px-6 py-14 text-center">
                <h3 className="text-lg font-semibold tracking-tight">
                  No prompts in the library yet
                </h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  Create a reusable prompt and it will show up here ready for runs and schedules.
                </p>
                <div className="mt-5">
                  <Button onClick={onOpenCreateModal}>
                    <Save className="w-4 h-4" />
                    Create Prompt
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      {previewDialog}
    </div>
  );
});
