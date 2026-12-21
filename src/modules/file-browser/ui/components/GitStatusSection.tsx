'use client';

import React from 'react';
import { cn } from '@/lib/utils';

export interface GitFileStatus {
  path: string;
  status: string;
  staged: boolean;
}

export interface FileAction {
  icon: React.ReactNode;
  title: string;
  onClick: () => void;
  destructive?: boolean;
  disabled?: boolean;
}

export interface GitStatusSectionAction {
  icon: React.ReactNode;
  label: string;
  onClick: () => Promise<void> | void;
  className?: string;
  disabled?: boolean;
}

export interface GitStatusSectionProps {
  title: string;
  titleClass: string;
  bgClass: string;
  headerIcon: React.ReactElement<{ className?: string }>;
  files: GitFileStatus[];
  busy: string | null;
  action?: GitStatusSectionAction;
  getActions: (file: GitFileStatus) => FileAction[];
}

const STATUS_COLORS: Record<string, string> = {
  modified: 'text-warning',
  added: 'text-success',
  deleted: 'text-destructive',
  renamed: 'text-primary',
  untracked: 'text-muted-foreground',
  copied: 'text-primary',
  unmerged: 'text-destructive',
};

const STATUS_LETTERS: Record<string, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  untracked: '?',
  copied: 'C',
  unmerged: 'U',
};

export function GitStatusSection({
  title,
  titleClass,
  bgClass,
  headerIcon,
  files,
  busy,
  action,
  getActions,
}: GitStatusSectionProps) {
  if (files.length === 0) {
    return null;
  }

  const icon = React.cloneElement(headerIcon, {
    className: cn('w-3 h-3', titleClass, headerIcon.props.className),
  });

  return (
    <div>
      <div className={cn('flex items-center justify-between px-4 py-2', bgClass)}>
        <div className="flex items-center gap-2">
          {icon}
          <span className={cn('text-[10px] font-bold uppercase tracking-widest', titleClass)}>
            {title} ({files.length})
          </span>
        </div>

        {action && (
          <button
            type="button"
            onClick={action.onClick}
            disabled={Boolean(busy || action.disabled)}
            className={cn(
              'flex items-center gap-1.5 text-[10px] font-semibold text-muted-foreground hover:text-foreground transition-colors disabled:cursor-wait disabled:opacity-50',
              action.className
            )}
          >
            {action.icon}
            {action.label}
          </button>
        )}
      </div>

      <div className="max-h-32 overflow-y-auto">
        {files.map((f) => (
          <FileStatusRow key={`s-${f.path}`} file={f} actions={getActions(f)} />
        ))}
      </div>
    </div>
  );
}

function FileStatusRow({ file, actions }: { file: GitFileStatus; actions: FileAction[] }) {
  const colorClass = STATUS_COLORS[file.status] || 'text-foreground';
  const letter = STATUS_LETTERS[file.status] || file.status[0]?.toUpperCase() || '?';

  return (
    <div className="flex items-center gap-2 px-4 py-1.5 hover:bg-accent/50 transition-colors group text-xs">
      <span className={cn('font-mono font-bold w-4 text-center text-[10px]', colorClass)}>
        {letter}
      </span>
      <span className="truncate flex-1 text-foreground/80" title={file.path}>
        {file.path}
      </span>
      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
        {actions.map((a, i) => (
          <button
            key={i}
            type="button"
            title={a.title}
            onClick={a.onClick}
            disabled={a.disabled}
            aria-label={a.title}
            className={cn(
              'p-1 rounded-md transition-colors disabled:cursor-wait disabled:opacity-50',
              a.destructive
                ? 'hover:bg-destructive/10 hover:text-destructive text-muted-foreground'
                : 'hover:bg-primary/10 hover:text-primary text-muted-foreground'
            )}
          >
            {a.icon}
          </button>
        ))}
      </div>
    </div>
  );
}
