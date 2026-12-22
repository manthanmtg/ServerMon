'use client';

import {
  Search,
  RefreshCcw,
  Sparkles,
  Plus,
  Terminal,
  Braces,
  Globe,
  Lock,
  LockOpen,
  ListFilter,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { memo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { cn, relativeTime } from '@/lib/utils';
import { MethodBadge } from './common/MethodBadge';
import { EmptyState } from './common/EmptyState';
import { METHOD_COLORS, TYPE_ICONS, METHODS, TYPES } from './common/constants';
import type { CustomEndpointDTO } from '../../types';

const ENDPOINT_ROW_VARIANTS = {
  hidden: { opacity: 0, y: 8, scale: 0.995 },
  show: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -4, scale: 0.995 },
};

const FILTER_SELECT_CLASS =
  'h-11 w-full rounded-xl border border-input bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-ring';

interface EndpointListProps {
  endpoints: CustomEndpointDTO[];
  total: number;
  loading: boolean;
  refreshing: boolean;
  selectedId: string | null;
  showDetail: boolean;
  search: string;
  filterMethod: string;
  filterType: string;
  filterEnabled: string;
  onSearch: (val: string) => void;
  onFilterMethod: (val: string) => void;
  onFilterType: (val: string) => void;
  onFilterEnabled: (val: string) => void;
  onRefresh: () => void;
  onSelect: (ep: CustomEndpointDTO) => void;
  onCreate: () => void;
  onShowTemplates: () => void;
  onToggle: (id: string) => void;
  isResizing: boolean;
}

export const EndpointList = memo(function EndpointList({
  endpoints,
  total,
  loading,
  refreshing,
  selectedId,
  showDetail,
  search,
  filterMethod,
  filterType,
  filterEnabled,
  onSearch,
  onFilterMethod,
  onFilterType,
  onFilterEnabled,
  onRefresh,
  onSelect,
  onCreate,
  onShowTemplates,
  onToggle,
  isResizing,
}: EndpointListProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = [filterMethod, filterType, filterEnabled].filter(Boolean).length;

  return (
    <div
      className={cn(
        'flex flex-col min-w-0 h-full',
        showDetail ? 'shrink-0 hidden lg:flex' : 'flex-1',
        !isResizing && 'transition-all duration-300'
      )}
    >
      {/* Toolbar */}
      <div className="mb-3 flex flex-wrap items-center gap-2 lg:mb-6 lg:gap-3">
        <div className="relative min-w-0 flex-1 lg:min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/60 lg:left-3.5" />
          <input
            type="search"
            aria-label="Search endpoints"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="Search endpoints..."
            className="h-11 w-full rounded-2xl border border-border/40 bg-background/50 pr-2 pl-9 text-base shadow-sm outline-none transition-all placeholder:text-muted-foreground/40 focus:ring-2 focus:ring-primary/20 lg:pr-4 lg:pl-10 lg:text-sm"
          />
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-haspopup="dialog"
          aria-expanded={filtersOpen}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            setFiltersOpen(true);
          }}
          className="h-11 shrink-0 rounded-2xl border-border/40 lg:hidden"
        >
          <ListFilter aria-hidden="true" className="size-4" />
          Filters{filterCount > 0 && ` (${filterCount})`}
        </Button>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="Refresh endpoints"
            className="h-11 w-11 p-0 rounded-2xl border-border/40 hover:bg-accent/50 shrink-0"
          >
            <RefreshCcw
              className={cn('w-4 h-4 text-muted-foreground', refreshing && 'animate-spin')}
            />
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={onShowTemplates}
            className="h-11 flex-1 sm:flex-none gap-2 rounded-2xl font-bold px-4 sm:px-5 border-border/40 hover:bg-accent/50 text-foreground"
          >
            <Sparkles className="w-4 h-4 text-primary" />
            <span className="inline">Templates</span>
          </Button>
          <Button
            size="sm"
            data-testid="new-endpoint-button"
            onClick={onCreate}
            className="h-11 flex-1 sm:flex-none gap-2 rounded-2xl font-bold px-4 sm:px-6 shadow-lg shadow-primary/20 transition-transform hover:scale-[1.02] active:scale-[0.98]"
          >
            <Plus className="w-4 h-4" />
            <span className="inline">New</span>
          </Button>
        </div>
      </div>

      <Dialog
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filter endpoints"
        className="items-end p-0!"
        contentClassName="max-w-none rounded-b-none pb-[env(safe-area-inset-bottom)]"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={filterCount === 0}
              onClick={() => {
                onFilterMethod('');
                onFilterType('');
                onFilterEnabled('');
              }}
            >
              Clear filters
            </Button>
            <Button type="button" size="lg" onClick={() => setFiltersOpen(false)}>
              Show endpoints
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm font-medium">
            HTTP method
            <select
              value={filterMethod}
              onChange={(event) => onFilterMethod(event.target.value)}
              className={FILTER_SELECT_CLASS}
            >
              <option value="">All methods</option>
              {METHODS.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Endpoint type
            <select
              value={filterType}
              onChange={(event) => onFilterType(event.target.value)}
              className={FILTER_SELECT_CLASS}
            >
              <option value="">All types</option>
              {TYPES.map((type) => (
                <option key={type} value={type}>
                  {type[0].toUpperCase() + type.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Status
            <select
              value={filterEnabled}
              onChange={(event) => onFilterEnabled(event.target.value)}
              className={FILTER_SELECT_CLASS}
            >
              <option value="">All statuses</option>
              <option value="true">Active</option>
              <option value="false">Disabled</option>
            </select>
          </label>
        </div>
      </Dialog>

      {/* Desktop filters */}
      <div className="mb-6 hidden flex-wrap items-center gap-2 overflow-x-auto pb-1 scrollbar-none lg:flex">
        <div
          role="group"
          aria-label="Method filter"
          className="flex items-center gap-1.5 p-1 bg-muted/20 rounded-xl border border-border/40"
        >
          <button
            aria-pressed={filterMethod === ''}
            onClick={() => onFilterMethod('')}
            className={cn(
              'px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all uppercase tracking-widest',
              filterMethod === ''
                ? 'bg-card text-foreground border-border shadow-sm'
                : 'border-transparent text-muted-foreground hover:bg-accent'
            )}
          >
            All
          </button>
          {METHODS.map((m) => {
            const colors = METHOD_COLORS[m];
            const active = filterMethod === m;
            return (
              <button
                key={m}
                aria-pressed={active}
                onClick={() => onFilterMethod(active ? '' : m)}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold border transition-all',
                  active
                    ? `${colors.bg} ${colors.text} ${colors.border}`
                    : 'border-transparent text-muted-foreground hover:bg-accent'
                )}
              >
                {m}
              </button>
            );
          })}
        </div>

        <div
          role="group"
          aria-label="Type filter"
          className="flex items-center gap-1.5 p-1 bg-muted/20 rounded-xl border border-border/40"
        >
          <button
            aria-pressed={filterType === ''}
            onClick={() => onFilterType('')}
            className={cn(
              'px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all uppercase tracking-widest',
              filterType === ''
                ? 'bg-card text-foreground border-border shadow-sm'
                : 'border-transparent text-muted-foreground hover:bg-accent'
            )}
          >
            All
          </button>
          {TYPES.map((t) => {
            const active = filterType === t;
            const Icon = TYPE_ICONS[t];
            return (
              <button
                key={t}
                aria-pressed={active}
                onClick={() => onFilterType(active ? '' : t)}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all flex items-center gap-1.5 capitalize',
                  active
                    ? 'bg-primary/10 text-primary border-primary/30'
                    : 'border-transparent text-muted-foreground hover:bg-accent'
                )}
              >
                <Icon className="w-3 h-3" />
                {t}
              </button>
            );
          })}
        </div>

        <div
          role="group"
          aria-label="Status filter"
          className="flex items-center gap-1.5 p-1 bg-muted/20 rounded-xl border border-border/40"
        >
          <button
            aria-pressed={filterEnabled === ''}
            onClick={() => onFilterEnabled('')}
            className={cn(
              'px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all uppercase tracking-widest',
              filterEnabled === ''
                ? 'bg-card text-foreground border-border shadow-sm'
                : 'border-transparent text-muted-foreground hover:bg-accent'
            )}
          >
            All
          </button>
          {(['true', 'false'] as const).map((val) => {
            const active = filterEnabled === val;
            return (
              <button
                key={val}
                aria-pressed={active}
                onClick={() => onFilterEnabled(active ? '' : val)}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all flex items-center gap-2',
                  active
                    ? val === 'true'
                      ? 'bg-success/10 text-success border-success/30'
                      : 'bg-muted text-muted-foreground border-border'
                    : 'border-transparent text-muted-foreground hover:bg-accent'
                )}
              >
                <span
                  className={cn(
                    'w-1.5 h-1.5 rounded-full',
                    val === 'true'
                      ? 'bg-success shadow-[0_0_8px_rgba(var(--success-rgb),0.6)]'
                      : 'bg-muted-foreground/40'
                  )}
                />
                {val === 'true' ? 'Active' : 'Disabled'}
              </button>
            );
          })}
        </div>
      </div>

      {/* Endpoint List */}
      <div
        className="flex-1 overflow-y-auto space-y-2.5 pr-2 custom-scrollbar"
        data-testid="endpoints-list"
      >
        {endpoints.length === 0 && !loading ? (
          <EmptyState onCreateNew={onCreate} onFromTemplate={onShowTemplates} />
        ) : (
          <AnimatePresence initial={false}>
            {endpoints.map((ep, index) => (
              <motion.div
                key={ep._id}
                data-testid="endpoint-list-item"
                layout
                variants={ENDPOINT_ROW_VARIANTS}
                initial="hidden"
                animate="show"
                exit="exit"
                transition={{
                  delay: index * 0.03,
                  type: 'spring',
                  stiffness: 500,
                  damping: 30,
                }}
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.997 }}
                onClick={() => onSelect(ep)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(ep);
                  }
                }}
                role="button"
                tabIndex={0}
                className={cn(
                  'w-full text-left p-4 rounded-2xl border transition-all group relative overflow-hidden cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/70 focus-visible:ring-offset-2',
                  selectedId === ep._id
                    ? 'bg-primary/5 border-primary/30 shadow-md ring-1 ring-primary/20'
                    : 'bg-card/50 border-border/40 hover:bg-accent/30 hover:border-border hover:shadow-sm'
                )}
              >
                {selectedId === ep._id && (
                  <div className="absolute left-0 top-0 bottom-0 w-1 bg-primary animate-in slide-in-from-left-full duration-300" />
                )}
                <div className="flex items-center gap-3 mb-2">
                  <MethodBadge method={ep.method} />
                  <span className="text-sm font-bold text-foreground truncate flex-1 group-hover:text-primary transition-colors">
                    {ep.name}
                  </span>
                  {ep.auth === 'token' ? (
                    <span title="Protected: Requires Bearer Token">
                      <Lock className="w-3.5 h-3.5 text-success/80 shrink-0 drop-shadow-[0_0_8px_rgba(var(--success-rgb),0.4)]" />
                    </span>
                  ) : (
                    <span title="Public: Accessible without authentication">
                      <LockOpen className="w-3.5 h-3.5 text-destructive/70 shrink-0 drop-shadow-[0_0_8px_rgba(var(--destructive-rgb),0.3)]" />
                    </span>
                  )}
                  <span
                    role="button"
                    tabIndex={0}
                    data-testid="endpoint-toggle"
                    aria-label={`${ep.enabled ? 'Disable' : 'Enable'} ${ep.name}`}
                    aria-pressed={ep.enabled}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggle(ep._id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        onToggle(ep._id);
                      }
                    }}
                    title={ep.enabled ? 'Disable' : 'Enable'}
                    className={cn(
                      'w-2 h-2 rounded-full shrink-0 cursor-pointer ring-4 ring-transparent hover:ring-muted/50 transition-all',
                      ep.enabled
                        ? 'bg-success shadow-[0_0_10px_rgba(var(--success-rgb),0.5)]'
                        : 'bg-muted-foreground/40'
                    )}
                  />
                </div>
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground/70">
                  <code className="truncate flex-1 font-mono bg-muted/30 px-1.5 py-0.5 rounded leading-none">
                    /api/endpoints/{ep.slug}
                  </code>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-muted-foreground/70 mt-2">
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-background/50 border border-border/40 font-bold uppercase tracking-tighter text-[9px] text-muted-foreground/80">
                      {ep.endpointType === 'script' ? (
                        <div className="flex items-center gap-1">
                          <Terminal className="w-2.5 h-2.5 text-primary/60" />
                          <span>{ep.scriptLang}</span>
                        </div>
                      ) : ep.endpointType === 'logic' ? (
                        <div className="flex items-center gap-1">
                          <Braces className="w-2.5 h-2.5 text-success/60" />
                          <span>Logic</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <Globe className="w-2.5 h-2.5 text-warning/60" />
                          <span>Webhook</span>
                        </div>
                      )}
                    </div>
                    <span className="font-medium">{ep.executionCount.toLocaleString()} hits</span>
                  </div>
                </div>
                {ep.lastExecutedAt && (
                  <div className="text-[10px] text-muted-foreground/50 mt-2 flex items-center justify-between border-t border-border/20 pt-2">
                    <span>Last run {relativeTime(ep.lastExecutedAt)}</span>
                    {ep.lastStatus && (
                      <span
                        className={cn(
                          'font-mono font-bold',
                          ep.lastStatus < 400 ? 'text-success/80' : 'text-destructive/80'
                        )}
                      >
                        {ep.lastStatus}
                      </span>
                    )}
                  </div>
                )}
              </motion.div>
            ))}
          </AnimatePresence>
        )}
      </div>

      <div className="pt-4 border-t border-border/40 text-[10px] text-muted-foreground/60 text-center font-medium uppercase tracking-widest">
        {total} endpoint{total !== 1 ? 's' : ''} reported
      </div>
    </div>
  );
});
