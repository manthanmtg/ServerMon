import { Activity, LayoutGrid, RefreshCw, Settings2, SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';

const tabs = [
  ['Overview', LayoutGrid],
  ['Workspace', SquareTerminal],
  ['Diagnostics', Activity],
  ['Settings', Settings2],
] as const;

type OrcaNavigationProps = {
  tab: string;
  onTabChange: (tab: string) => void;
  refreshing: boolean;
  onRefresh: () => void;
};

export function OrcaNavigation({ tab, onTabChange, refreshing, onRefresh }: OrcaNavigationProps) {
  return (
    <nav aria-label="Orca views" className="flex flex-wrap items-center gap-1 border-b pb-2">
      {tabs.map(([name, Icon]) => (
        <Button
          key={name}
          variant="ghost"
          aria-pressed={name === tab}
          onClick={() => onTabChange(name)}
        >
          <Icon size={16} aria-hidden="true" />
          {name}
        </Button>
      ))}
      <Button
        className="ml-auto"
        variant="ghost"
        aria-label="Refresh status"
        disabled={refreshing}
        onClick={onRefresh}
      >
        <RefreshCw
          size={16}
          aria-hidden="true"
          className={refreshing ? 'animate-spin' : undefined}
        />
      </Button>
    </nav>
  );
}
