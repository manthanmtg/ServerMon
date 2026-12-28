'use client';

import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { ArrowUpDown, CornerDownLeft, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  buildGlobalSearchItems,
  rankCommandSearchItems,
  type CommandSearchItem,
} from './commandSearchUtils';
import { useOverlayAccessibility } from '@/components/ui/overlay/useOverlayAccessibility';

interface CommandSearchProps {
  isOpen: boolean;
  onClose: () => void;
  items?: CommandSearchItem[];
}

const subscribeToClient = () => () => undefined;

export default function CommandSearch({ isOpen, onClose, items }: CommandSearchProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const mounted = useSyncExternalStore(
    subscribeToClient,
    () => true,
    () => false
  );
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const searchItems = useMemo(() => items ?? buildGlobalSearchItems(), [items]);
  const results = useMemo(
    () => rankCommandSearchItems(searchItems, query, 9),
    [query, searchItems]
  );

  useOverlayAccessibility({
    open: isOpen && mounted,
    containerRef: dialogRef,
    initialFocusRef: inputRef,
    onEscape: onClose,
  });

  const handleQueryChange = useCallback((value: string) => {
    setQuery(value);
    setSelectedIndex(0);
  }, []);

  const selectedItem = results[selectedIndex];

  const selectItem = useCallback(
    (item: CommandSearchItem) => {
      router.push(item.href);
      onClose();
    },
    [onClose, router]
  );

  const handleResultMouseEnter = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const index = Number(event.currentTarget.dataset.index);
    if (!Number.isNaN(index)) {
      setSelectedIndex(index);
    }
  }, []);

  const handleResultClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const index = Number(event.currentTarget.dataset.index);
      const item = results[index];
      if (!Number.isNaN(index) && item) {
        selectItem(item);
      }
    },
    [results, selectItem]
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const nextIndex = Math.min(selectedIndex + 1, Math.max(results.length - 1, 0));
        resultsRef.current
          ?.querySelector<HTMLElement>(`[data-index="${nextIndex}"]`)
          ?.scrollIntoView({
            block: 'nearest',
          });
        setSelectedIndex((current) => Math.min(current + 1, Math.max(results.length - 1, 0)));
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        const nextIndex = Math.max(selectedIndex - 1, 0);
        resultsRef.current
          ?.querySelector<HTMLElement>(`[data-index="${nextIndex}"]`)
          ?.scrollIntoView({
            block: 'nearest',
          });
        setSelectedIndex((current) => Math.max(current - 1, 0));
        return;
      }

      if (event.key === 'Enter' && selectedItem) {
        event.preventDefault();
        selectItem(selectedItem);
      }
    },
    [results, selectedIndex, selectedItem, selectItem]
  );

  if (!mounted || !isOpen) return null;

  return createPortal(
    <div
      data-overlay-root
      className="fixed inset-0 z-[80] flex items-start justify-center bg-background/70 px-3 pt-[14vh] backdrop-blur-sm sm:px-6"
    >
      <button
        type="button"
        aria-label="Close search"
        className="absolute inset-0 cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        className="relative w-full max-w-2xl overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Search"
      >
        <div className="flex min-h-[56px] items-center gap-3 border-b border-border px-4">
          <Search className="h-5 w-5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(event) => handleQueryChange(event.target.value)}
            onKeyDown={handleKeyDown}
            aria-label="Search modules, pages, and actions"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-search-results"
            aria-activedescendant={selectedItem ? `command-search-${selectedItem.id}` : undefined}
            placeholder="Search modules, pages, and actions"
            className="h-14 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:h-9 sm:w-9 sm:min-h-0 sm:min-w-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          ref={resultsRef}
          id="command-search-results"
          role="listbox"
          className="max-h-[60vh] overflow-y-auto p-2"
        >
          {results.length > 0 ? (
            results.map((item, index) => {
              const Icon = item.icon;
              const selected = index === selectedIndex;
              return (
                <button
                  key={item.id}
                  id={`command-search-${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-index={index}
                  onMouseEnter={handleResultMouseEnter}
                  onClick={handleResultClick}
                  className={cn(
                    'flex min-h-[56px] w-full items-center gap-3 rounded-md px-3 text-left transition-colors',
                    selected ? 'bg-accent text-accent-foreground' : 'text-popover-foreground'
                  )}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground">
                    {Icon ? <Icon className="h-4 w-4" /> : <Search className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{item.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {item.group}
                    </span>
                  </span>
                  {selected && <CornerDownLeft className="h-4 w-4 text-muted-foreground" />}
                </button>
              );
            })
          ) : (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground">
              No results found.
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <ArrowUpDown className="h-3.5 w-3.5" />
            Move
          </span>
          <span className="flex items-center gap-1.5">
            <CornerDownLeft className="h-3.5 w-3.5" />
            Open
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
