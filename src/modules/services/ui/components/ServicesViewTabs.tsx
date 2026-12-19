import type { KeyboardEvent, ReactNode } from 'react';
import { Activity, AlertTriangle, Cog, Timer } from 'lucide-react';
import { cn } from '@/lib/utils';

const tabs = [
  { name: 'Services', icon: Cog },
  { name: 'Resources', icon: Activity },
  { name: 'Timers', icon: Timer },
  { name: 'Alerts', icon: AlertTriangle },
] as const;

export type ViewTab = (typeof tabs)[number]['name'];

interface ServicesViewTabsProps {
  alertsCount: number;
  selectedTab: ViewTab;
  onTabChange: (tab: ViewTab) => void;
  children: ReactNode;
}

export function ServicesViewTabs({
  alertsCount,
  selectedTab,
  onTabChange,
  children,
}: ServicesViewTabsProps) {
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
        next = (index + tabs.length - 1) % tabs.length;
        break;
      case 'ArrowRight':
        next = (index + 1) % tabs.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    onTabChange(tabs[next].name);
    document.getElementById(`services-tab-${next}`)?.focus();
  }

  return (
    <>
      <div
        role="tablist"
        aria-label="Service sections"
        className="grid grid-cols-4 gap-1 rounded-xl border border-border bg-muted/50 p-1"
      >
        {tabs.map(({ name, icon: Icon }, index) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`services-tab-${index}`}
            aria-controls={`services-panel-${index}`}
            aria-selected={selectedTab === name}
            tabIndex={selectedTab === name ? 0 : -1}
            onClick={() => onTabChange(name)}
            onKeyDown={(event) => navigate(event, index)}
            className={cn(
              'flex min-h-11 flex-col items-center justify-center gap-1 rounded-lg py-2 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-primary @min-[24rem]:text-xs @min-[34rem]:flex-row @min-[34rem]:gap-2 @min-[34rem]:text-sm',
              selectedTab === name
                ? 'bg-primary/15 text-foreground shadow-sm ring-1 ring-primary/60'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            <span className="flex items-center gap-1">
              <Icon className="size-4" aria-hidden="true" />
              {name === 'Alerts' && alertsCount > 0 && (
                <span className="rounded-full bg-destructive px-1.5 text-xs text-destructive-foreground">
                  {alertsCount}
                </span>
              )}
            </span>
            {name}
          </button>
        ))}
      </div>
      {tabs.map(({ name }, index) => (
        <div
          key={name}
          role="tabpanel"
          id={`services-panel-${index}`}
          aria-labelledby={`services-tab-${index}`}
          tabIndex={0}
          hidden={selectedTab !== name}
          className="min-w-0 space-y-3 rounded-xl focus-visible:outline-primary"
        >
          {selectedTab === name && children}
        </div>
      ))}
    </>
  );
}
