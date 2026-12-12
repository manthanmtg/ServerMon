'use client';

import {
  ArrowLeft,
  Bot,
  ChevronRight,
  FileJson,
  FolderOpen,
  HardDrive,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { RunnerSettingsSection } from '../types';

export function RunnerSettingsIndex({
  section,
  onSelect,
  enabledProfiles,
  workspaceCount,
  templateCount,
}: {
  section: RunnerSettingsSection | null;
  onSelect: (section: RunnerSettingsSection | null) => void;
  enabledProfiles: number;
  workspaceCount: number;
  templateCount: number;
}) {
  const items = [
    { id: 'profiles', label: 'Profiles', detail: `${enabledProfiles} enabled`, Icon: Bot },
    {
      id: 'workspaces',
      label: 'Workspaces',
      detail: `${workspaceCount} configured`,
      Icon: FolderOpen,
    },
    {
      id: 'templates',
      label: 'Prompt templates',
      detail: `${templateCount} saved`,
      Icon: Sparkles,
    },
    {
      id: 'runtime',
      label: 'Runtime & retention',
      detail: 'Concurrency, storage, and cleanup',
      Icon: HardDrive,
    },
    {
      id: 'bundle',
      label: 'Import / export',
      detail: 'Review and transfer configuration',
      Icon: FileJson,
    },
  ] as const;

  if (section) {
    return (
      <Button variant="ghost" className="min-h-11 px-1" onClick={() => onSelect(null)}>
        <ArrowLeft aria-hidden="true" className="size-4" /> All settings
      </Button>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
      {items.map(({ id, label, detail, Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() => onSelect(id)}
          className="flex min-h-16 w-full items-center gap-3 border-b border-border/60 px-3.5 py-2 text-left last:border-b-0 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Icon aria-hidden="true" className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{label}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </button>
      ))}
    </div>
  );
}
