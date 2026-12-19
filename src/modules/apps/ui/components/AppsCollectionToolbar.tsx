'use client';

import { LayoutGrid, List, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { AppsCollectionFilter } from '../appPresentation';

export type AppsCollectionView = 'grid' | 'list';

interface AppsCollectionToolbarProps {
  query: string;
  filter: AppsCollectionFilter;
  view: AppsCollectionView;
  resultCount: number;
  totalCount: number;
  onQueryChange: (query: string) => void;
  onFilterChange: (filter: AppsCollectionFilter) => void;
  onViewChange: (view: AppsCollectionView) => void;
}

const filters: Array<{ id: AppsCollectionFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'running', label: 'Running' },
  { id: 'attention', label: 'Needs attention' },
  { id: 'busy', label: 'Busy' },
];

export function AppsCollectionToolbar({
  query,
  filter,
  view,
  resultCount,
  totalCount,
  onQueryChange,
  onFilterChange,
  onViewChange,
}: AppsCollectionToolbarProps) {
  return (
    <div className="flex flex-col gap-2 sm:rounded-xl sm:border sm:border-border sm:bg-card/60 sm:p-3 xl:flex-row xl:items-center xl:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            role="searchbox"
            aria-label="Search apps"
            placeholder="Search apps…"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            className="min-h-11 w-full rounded-lg border border-input bg-background py-2 pl-10 pr-2 text-base outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/20 xl:text-sm"
          />
        </div>
        <p className="text-xs tabular-nums text-muted-foreground max-sm:sr-only" aria-live="polite">
          {resultCount} of {totalCount} apps
        </p>
        <div
          role="group"
          className="flex rounded-lg bg-muted/50 ring-1 ring-border"
          aria-label="Apps view"
        >
          {(['grid', 'list'] as const).map((mode) => {
            const Icon = mode === 'grid' ? LayoutGrid : List;
            return (
              <Button
                key={mode}
                type="button"
                size="icon"
                variant="ghost"
                className="h-11! w-11!"
                aria-label={mode === 'grid' ? 'Grid view' : 'List view'}
                aria-pressed={view === mode}
                onClick={() => onViewChange(mode)}
              >
                <Icon className="size-4" />
              </Button>
            );
          })}
        </div>
      </div>
      <div
        className="grid grid-cols-[1fr_1.6fr_2.4fr_1.2fr] rounded-lg bg-muted/40 sm:flex sm:gap-1 sm:bg-transparent"
        role="group"
        aria-label="Filter apps"
      >
        {filters.map((entry) => (
          <Button
            key={entry.id}
            type="button"
            size="sm"
            variant="ghost"
            className="h-auto! min-h-11! min-w-11! max-sm:px-1 sm:text-sm"
            aria-pressed={filter === entry.id}
            onClick={() => onFilterChange(entry.id)}
          >
            {entry.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
