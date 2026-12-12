'use client';

import { useState } from 'react';
import {
  Activity,
  Bookmark,
  Braces,
  CalendarClock,
  ChevronRight,
  Circle,
  KeyRound,
  LayoutDashboard,
  MoreHorizontal,
  Settings2,
} from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';

export type ScriptRunnerView =
  | 'overview'
  | 'workspace'
  | 'saved'
  | 'schedules'
  | 'environment'
  | 'runs'
  | 'settings';

const VIEW_LABELS: Record<ScriptRunnerView, string> = {
  overview: 'Overview',
  workspace: 'Workspace',
  saved: 'Saved Scripts',
  schedules: 'Schedules',
  environment: 'Env Vars',
  runs: 'Runs',
  settings: 'Settings',
};

export function ScriptMobileNavigation({
  activeView,
  onNavigate,
  activeRunsCount,
  workerLabel,
  workerOnline,
}: {
  activeView: ScriptRunnerView;
  onNavigate: (view: ScriptRunnerView) => void;
  activeRunsCount: number;
  workerLabel: string;
  workerOnline: boolean;
}) {
  const [moreOpen, setMoreOpen] = useState(false);

  const moreItems: Array<{
    id: ScriptRunnerView;
    label: string;
    Icon: typeof LayoutDashboard;
  }> = [
    { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
    { id: 'schedules', label: 'Schedules', Icon: CalendarClock },
    { id: 'environment', label: 'Env Vars', Icon: KeyRound },
    { id: 'settings', label: 'Settings', Icon: Settings2 },
  ];

  const destinations = [
    {
      label: 'Workspace',
      Icon: Braces,
      current: activeView === 'workspace',
      badge: 0,
      select: () => onNavigate('workspace'),
    },
    {
      label: 'Runs',
      Icon: Activity,
      current: activeView === 'runs',
      badge: activeRunsCount,
      select: () => onNavigate('runs'),
    },
    {
      label: 'Saved',
      Icon: Bookmark,
      current: activeView === 'saved',
      badge: 0,
      select: () => onNavigate('saved'),
    },
    {
      label: 'More',
      Icon: MoreHorizontal,
      current: moreItems.some(({ id }) => id === activeView),
      badge: 0,
      select: () => setMoreOpen(true),
    },
  ];

  return (
    <div className="min-w-0 lg:hidden">
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        <h1 className="text-2xl font-semibold tracking-tight">{VIEW_LABELS[activeView]}</h1>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
            workerOnline
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
              : 'border-border bg-muted/50 text-muted-foreground'
          )}
        >
          <Circle size={7} fill="currentColor" aria-hidden="true" />
          {workerLabel}
        </span>
      </div>

      <nav
        aria-label="Script Runner mobile"
        className="fixed inset-x-0 bottom-0 z-45 grid grid-cols-4 border-t border-border bg-background/95 px-[max(0.5rem,env(safe-area-inset-left))] pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] shadow-lg backdrop-blur-xl"
      >
        {destinations.map(({ label, Icon, current, badge, select }) => (
          <button
            key={label}
            type="button"
            aria-current={current ? 'page' : undefined}
            aria-haspopup={label === 'More' ? 'dialog' : undefined}
            aria-expanded={label === 'More' ? moreOpen : undefined}
            onClick={select}
            className={cn(
              'relative flex min-h-13 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-ring',
              current ? 'text-primary' : 'text-muted-foreground'
            )}
          >
            <span className={cn('relative rounded-xl px-3 py-1', current && 'bg-primary/15')}>
              <Icon aria-hidden="true" className="size-4.5" />
              {badge > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                  {badge}
                </span>
              )}
            </span>
            {label}
          </button>
        ))}
      </nav>

      <Dialog
        open={moreOpen}
        onOpenChange={setMoreOpen}
        title="More in Script Runner"
        className="items-end p-0"
        contentClassName="w-full max-w-none rounded-b-none pb-[env(safe-area-inset-bottom)]"
      >
        <div className="space-y-1">
          {moreItems.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={activeView === id ? 'page' : undefined}
              onClick={() => {
                setMoreOpen(false);
                onNavigate(id);
              }}
              className={cn(
                'flex min-h-13 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring',
                id === activeView && 'bg-primary/10 text-primary'
              )}
            >
              <Icon aria-hidden="true" className="size-4" />
              <span className="flex-1">{label}</span>
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
            </button>
          ))}
        </div>
      </Dialog>
    </div>
  );
}
