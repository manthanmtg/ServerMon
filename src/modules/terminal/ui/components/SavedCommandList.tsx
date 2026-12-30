'use client';

import React, { memo } from 'react';
import {
  X,
  Play,
  Pencil,
  Trash2,
  FolderOpen,
  Copy,
  Check,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';

export interface SavedCommand {
  _id: string;
  name: string;
  command: string;
  description?: string;
  category?: string;
  createdBy: string;
  createdAt: string;
}

interface SavedCommandRowProps {
  cmd: SavedCommand;
  isCopied: boolean;
  isConfirmingDelete: boolean;
  onRun: (command: string) => void;
  onCopy: (command: string, id: string) => void;
  onEdit: (cmd: SavedCommand) => void;
  onRequestDelete: (id: string) => void;
  onConfirmDelete: (id: string) => void;
  onCancelDelete: () => void;
}

const SavedCommandRow = memo(function SavedCommandRow({
  cmd,
  isCopied,
  isConfirmingDelete,
  onRun,
  onCopy,
  onEdit,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
}: SavedCommandRowProps) {
  return (
    <div className="group px-4 py-3 hover:bg-secondary/20 transition-colors">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground truncate">{cmd.name}</p>
          {cmd.description && (
            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{cmd.description}</p>
          )}
          <div className="mt-1.5 flex items-center gap-2">
            <code className="text-xs font-mono text-primary/80 bg-primary/5 border border-primary/10 rounded px-2 py-0.5 max-w-full truncate block">
              {cmd.command}
            </code>
          </div>
        </div>
        <div className="flex items-center justify-end gap-1 shrink-0 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
          <button
            className="p-1.5 rounded-md text-muted-foreground hover:text-success hover:bg-success/10 transition-colors min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:p-1.5 flex items-center justify-center"
            onClick={() => onRun(cmd.command)}
            title="Run command"
          >
            <Play className="w-3.5 h-3.5" />
          </button>
          <button
            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:p-1.5 flex items-center justify-center"
            onClick={() => onCopy(cmd.command, cmd._id)}
            title="Copy command"
          >
            {isCopied ? (
              <Check className="w-3.5 h-3.5 text-success" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:p-1.5 flex items-center justify-center"
            onClick={() => onEdit(cmd)}
            title="Edit command"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          {isConfirmingDelete ? (
            <div className="flex items-center gap-1">
              <button
                className="p-1.5 rounded-md text-destructive hover:bg-destructive/10 transition-colors min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:p-1.5 flex items-center justify-center text-xs font-medium"
                onClick={() => onConfirmDelete(cmd._id)}
                title="Confirm delete"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                className="p-1.5 rounded-md text-muted-foreground hover:bg-accent transition-colors min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:p-1.5 flex items-center justify-center"
                onClick={onCancelDelete}
                title="Cancel delete"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:p-1.5 flex items-center justify-center"
              onClick={() => onRequestDelete(cmd._id)}
              title="Delete command"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

export interface SavedCommandListProps {
  categories: string[];
  grouped: Record<string, SavedCommand[]>;
  collapsedCategories: Set<string>;
  copiedId: string | null;
  deleteConfirmId: string | null;
  onToggleCategory: (category: string) => void;
  onRun: (command: string) => void;
  onCopy: (command: string, id: string) => void;
  onEdit: (cmd: SavedCommand) => void;
  onRequestDelete: (id: string) => void;
  onConfirmDelete: (id: string) => void;
  onCancelDelete: () => void;
}

export const SavedCommandList = memo(function SavedCommandList({
  categories,
  grouped,
  collapsedCategories,
  copiedId,
  deleteConfirmId,
  onToggleCategory,
  onRun,
  onCopy,
  onEdit,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
}: SavedCommandListProps) {
  return (
    <div className="divide-y divide-border/50">
      {categories.map((category) => (
        <div key={category}>
          <button
            className="w-full flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider hover:bg-secondary/30 transition-colors"
            onClick={() => onToggleCategory(category)}
          >
            {collapsedCategories.has(category) ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
            <FolderOpen className="w-3.5 h-3.5" />
            <span>{category}</span>
            <span className="ml-auto text-[10px] font-normal bg-secondary rounded-full px-2 py-0.5">
              {grouped[category].length}
            </span>
          </button>
          {!collapsedCategories.has(category) && (
            <div className="divide-y divide-border/30">
              {grouped[category].map((cmd) => (
                <SavedCommandRow
                  key={cmd._id}
                  cmd={cmd}
                  isCopied={copiedId === cmd._id}
                  isConfirmingDelete={deleteConfirmId === cmd._id}
                  onRun={onRun}
                  onCopy={onCopy}
                  onEdit={onEdit}
                  onRequestDelete={onRequestDelete}
                  onConfirmDelete={onConfirmDelete}
                  onCancelDelete={onCancelDelete}
                />
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
});
