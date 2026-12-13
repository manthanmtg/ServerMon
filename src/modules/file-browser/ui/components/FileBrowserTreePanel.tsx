'use client';

import {
  Check,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  LoaderCircle,
  PanelLeftClose,
} from 'lucide-react';

import { Drawer } from '@/components/ui/Drawer';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface FileBrowserTreeNode {
  name: string;
  path: string;
  hasChildren: boolean;
  isDirectory: boolean;
  children?: FileBrowserTreeNode[];
}

interface TreeBranchProps {
  node: FileBrowserTreeNode;
  currentPath: string;
  expanded: Set<string>;
  loadingPaths: Set<string>;
  onToggle: (path: string, isExpanded: boolean) => void | Promise<void>;
  onSelectDirectory: (path: string) => void;
  onSelectFile: (path: string) => void;
  onCloseMobileTree?: () => void;
  depth?: number;
}

function TreeBranch({
  node,
  currentPath,
  expanded,
  loadingPaths,
  onToggle,
  onSelectDirectory,
  onSelectFile,
  onCloseMobileTree,
  depth = 0,
}: TreeBranchProps) {
  const isExpanded = expanded.has(node.path);
  const isActive = currentPath === node.path;
  const isFolder = node.isDirectory;
  const expandable = isFolder && (node.hasChildren || Boolean(node.children?.length));
  const label = onCloseMobileTree && node.path === '/' ? 'Root' : node.name || node.path;

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-0.5">
        <button
          className={cn(
            'size-11 shrink-0 lg:size-7 rounded-lg text-muted-foreground lg:text-muted-foreground/50 active:bg-accent hover:bg-accent hover:text-foreground transition-colors flex items-center justify-center',
            !expandable && 'invisible'
          )}
          onClick={(e) => {
            e.stopPropagation();
            void onToggle(node.path, isExpanded);
          }}
          disabled={!expandable}
          aria-expanded={expandable ? isExpanded : undefined}
          aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${label}`}
        >
          <ChevronRight
            className={cn(
              'size-4 lg:size-3.5 motion-safe:transition-transform duration-200',
              isExpanded && 'rotate-90'
            )}
          />
        </button>
        <button
          onClick={() => {
            if (isFolder) {
              if (expandable && !isExpanded) void onToggle(node.path, false);
              onSelectDirectory(node.path);
            } else {
              onSelectFile(node.path);
            }
            onCloseMobileTree?.();
          }}
          className={cn(
            'flex min-w-0 min-h-11 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm transition-colors active:bg-accent lg:min-h-8 lg:gap-2 lg:rounded-lg lg:px-2 lg:py-0 lg:text-[13px]',
            isActive
              ? 'bg-primary/10 text-foreground lg:text-primary font-semibold shadow-sm border border-primary/20'
              : 'text-foreground lg:text-muted-foreground/80 hover:bg-accent/50 hover:text-foreground border border-transparent'
          )}
          aria-current={isActive ? 'location' : undefined}
          title={node.path}
        >
          {isFolder ? (
            isExpanded ? (
              <FolderOpen className="size-[18px] lg:size-3.5 shrink-0 text-primary lg:text-primary/70" />
            ) : (
              <Folder className="size-[18px] lg:size-3.5 shrink-0 text-primary lg:text-primary/70" />
            )
          ) : (
            <FileText className="size-[18px] lg:size-3.5 shrink-0 text-muted-foreground lg:text-muted-foreground/40" />
          )}
          <span className="wrap-anywhere lg:truncate">{label}</span>
          {isActive && <Check aria-hidden="true" className="ml-auto size-4 shrink-0 lg:hidden" />}
          {loadingPaths.has(node.path) && (
            <LoaderCircle className="ml-auto size-3 shrink-0 motion-safe:animate-spin text-primary" />
          )}
        </button>
      </div>
      {isExpanded && node.children && (
        <div
          className={cn(
            'space-y-1 lg:space-y-0 lg:ml-3.5 lg:border-l lg:border-border/40 lg:pl-2 lg:py-0.5',
            depth < 5 && 'ml-3 border-l border-border pl-1'
          )}
        >
          {node.children.map((child) => (
            <TreeBranch
              key={child.path}
              node={child}
              depth={depth + 1}
              currentPath={currentPath}
              expanded={expanded}
              loadingPaths={loadingPaths}
              onToggle={onToggle}
              onSelectDirectory={onSelectDirectory}
              onSelectFile={onSelectFile}
              onCloseMobileTree={onCloseMobileTree}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface FileBrowserTreePanelProps {
  mobile: boolean;
  tree: FileBrowserTreeNode[];
  currentPath: string;
  expandedPaths: Set<string>;
  loadingPaths: Set<string>;
  width: number;
  onTogglePath: (path: string, isExpanded: boolean) => void | Promise<void>;
  onSelectDirectory: (path: string) => void;
  onSelectFile: (path: string) => void;
  onCreateDirectory: () => void;
  onClose: () => void;
}

export function FileBrowserTreePanel({
  mobile,
  tree,
  currentPath,
  expandedPaths,
  loadingPaths,
  width,
  onTogglePath,
  onSelectDirectory,
  onSelectFile,
  onCreateDirectory,
  onClose,
}: FileBrowserTreePanelProps) {
  const branches = tree.map((node) => (
    <TreeBranch
      key={node.path}
      node={node}
      currentPath={currentPath}
      expanded={expandedPaths}
      loadingPaths={loadingPaths}
      onToggle={onTogglePath}
      onSelectDirectory={onSelectDirectory}
      onSelectFile={onSelectFile}
      onCloseMobileTree={mobile ? onClose : undefined}
    />
  ));

  if (mobile) {
    return (
      <Drawer
        open
        fillViewport
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title="Directory tree"
        description={
          <span className="line-clamp-2 font-mono text-xs wrap-anywhere">{currentPath}</span>
        }
        className="pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
        bodyClassName="space-y-1 overscroll-contain custom-scrollbar"
        footer={
          <Button
            className="h-11 w-full rounded-xl"
            onClick={() => {
              onClose();
              onCreateDirectory();
            }}
          >
            <FolderPlus className="size-4" />
            New folder
          </Button>
        }
      >
        {branches}
      </Drawer>
    );
  }

  return (
    <div
      className="relative z-30 hidden shrink-0 flex-col overflow-hidden border-r border-border/50 bg-secondary/5 lg:flex"
      style={{ width }}
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-border/40">
        <h3 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          Directory Tree
        </h3>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 text-muted-foreground"
          onClick={onCreateDirectory}
          aria-label="Create directory"
        >
          <FolderPlus className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-1 custom-scrollbar">{branches}</div>
      <div className="flex items-center justify-center py-2 border-t border-border/40 shrink-0">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-full mx-2 gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
          onClick={onClose}
        >
          <PanelLeftClose className="h-3.5 w-3.5" />
          Collapse
        </Button>
      </div>
    </div>
  );
}
