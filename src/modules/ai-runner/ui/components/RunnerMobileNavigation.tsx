'use client';

import { useState } from 'react';
import {
  CalendarClock,
  ChevronRight,
  History,
  ListChecks,
  MoreHorizontal,
  RefreshCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';
import { TAB_META } from '../constants';
import type { ViewTab } from '../types';

export function RunnerMobileNavigation({
  activeTab,
  onNavigate,
  onRefresh,
  refreshing,
}: {
  activeTab: ViewTab;
  onNavigate: (tab: ViewTab) => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const isRuns = activeTab === 'history' || activeTab === 'autoflow-runs';
  const moreTabs = TAB_META.filter(
    ({ id }) => id === 'prompts' || id === 'logs' || id === 'settings'
  );
  const title = TAB_META.find(({ id }) => id === activeTab)?.label;
  const destinations = [
    {
      label: 'AutoFlow',
      Icon: ListChecks,
      current: activeTab === 'autoflows',
      select: () => onNavigate('autoflows'),
    },
    { label: 'Runs', Icon: History, current: isRuns, select: () => onNavigate('history') },
    {
      label: 'Schedules',
      Icon: CalendarClock,
      current: activeTab === 'schedules',
      select: () => onNavigate('schedules'),
    },
    {
      label: 'More',
      Icon: MoreHorizontal,
      current: moreTabs.some(({ id }) => id === activeTab),
      select: () => setMoreOpen(true),
    },
  ];

  return (
    <div className="min-w-0 lg:hidden">
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        <h2 className="text-2xl font-semibold tracking-tight">
          {isRuns ? 'Runs' : activeTab === 'logs' ? 'System logs' : title}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          className="size-11 rounded-xl"
          aria-label="Refresh AI Runner"
          loading={refreshing}
          onClick={onRefresh}
        >
          <RefreshCcw aria-hidden="true" className="size-4" />
        </Button>
      </div>
      {isRuns && (
        <nav
          aria-label="Run views"
          className="mb-3 grid grid-cols-2 gap-1 rounded-2xl border border-border/60 bg-muted/40 p-1"
        >
          {(['history', 'autoflow-runs'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              aria-current={activeTab === tab ? 'page' : undefined}
              onClick={() => onNavigate(tab)}
              className={cn(
                'min-h-11 rounded-xl px-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring',
                activeTab === tab ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'
              )}
            >
              {tab === 'history' ? 'History' : 'AutoFlow runs'}
            </button>
          ))}
        </nav>
      )}
      <nav
        aria-label="AI Runner"
        className="fixed inset-x-0 bottom-0 z-45 grid grid-cols-4 border-t border-border bg-background/95 px-[max(0.5rem,env(safe-area-inset-left))] pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] shadow-lg backdrop-blur-xl"
      >
        {destinations.map(({ label, Icon, current, select }) => (
          <button
            key={label}
            type="button"
            aria-current={current ? 'page' : undefined}
            aria-haspopup={label === 'More' ? 'dialog' : undefined}
            aria-expanded={label === 'More' ? moreOpen : undefined}
            onClick={select}
            className={cn(
              'flex min-h-13 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-ring',
              current ? 'text-primary' : 'text-muted-foreground'
            )}
          >
            <span className={cn('rounded-xl px-3 py-1', current && 'bg-primary/15')}>
              <Icon aria-hidden="true" className="size-4.5" />
            </span>
            {label}
          </button>
        ))}
      </nav>
      <Dialog
        open={moreOpen}
        onOpenChange={setMoreOpen}
        title="More in AI Runner"
        className="items-end p-0"
        contentClassName="w-full max-w-none rounded-b-none pb-[env(safe-area-inset-bottom)]"
      >
        <div className="space-y-1">
          {moreTabs.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              aria-current={activeTab === id ? 'page' : undefined}
              onClick={() => {
                setMoreOpen(false);
                onNavigate(id);
              }}
              className={cn(
                'flex min-h-13 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring',
                id === activeTab && 'bg-primary/10 text-primary'
              )}
            >
              {icon}
              <span className="flex-1">{label}</span>
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
            </button>
          ))}
        </div>
      </Dialog>
    </div>
  );
}
