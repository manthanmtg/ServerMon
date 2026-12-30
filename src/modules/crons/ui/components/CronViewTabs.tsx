'use client';

import { Clock, FolderOpen, History, Terminal } from 'lucide-react';
import { cn } from '@/lib/utils';

const viewTabs = [
  { tab: 'jobs', icon: Clock, label: 'jobs', shortLabel: 'Jobs' },
  { tab: 'system', icon: FolderOpen, label: 'system', shortLabel: 'System' },
  { tab: 'manual', icon: History, label: 'manual run history', shortLabel: 'History' },
  { tab: 'logs', icon: Terminal, label: 'system logs', shortLabel: 'Logs' },
] as const;

export type ViewTab = (typeof viewTabs)[number]['tab'];

interface CronViewTabsProps {
  viewTab: ViewTab;
  onChange: (tab: ViewTab) => void;
}

export function CronViewTabs({ viewTab, onChange }: CronViewTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="Cron views"
      className="grid grid-cols-4 border-b border-border @xl:flex @xl:gap-5"
    >
      {viewTabs.map(({ tab, icon: Icon, label, shortLabel }, index) => (
        <button
          key={tab}
          type="button"
          id={`cron-view-tab-${tab}`}
          role="tab"
          aria-label={label}
          aria-selected={viewTab === tab}
          aria-controls={`cron-view-panel-${tab}`}
          tabIndex={viewTab === tab ? 0 : -1}
          onClick={() => onChange(tab)}
          onKeyDown={(event) => {
            const nextIndex = {
              ArrowLeft: index - 1,
              ArrowRight: index + 1,
              Home: 0,
              End: viewTabs.length - 1,
            }[event.key];
            if (nextIndex === undefined) return;
            event.preventDefault();
            const next = viewTabs[(nextIndex + viewTabs.length) % viewTabs.length].tab;
            onChange(next);
            document.getElementById(`cron-view-tab-${next}`)?.focus();
          }}
          className={cn(
            'flex min-h-11 items-center justify-center gap-1.5 border-b-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @xl:px-2',
            viewTab === tab
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <Icon className="hidden size-4 @sm:block" />
          <span className="capitalize hidden @xl:inline">{label}</span>
          <span className="@xl:hidden">{shortLabel}</span>
        </button>
      ))}
    </div>
  );
}
