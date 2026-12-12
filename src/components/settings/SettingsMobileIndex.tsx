'use client';

import {
  ArrowLeft,
  Box,
  ChevronRight,
  Info,
  Layout,
  Palette,
  RefreshCw,
  Shield,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';

export type SettingsSection =
  | 'appearance'
  | 'branding'
  | 'quick-access'
  | 'modules'
  | 'security'
  | 'updates'
  | 'about';

export const SETTINGS_SECTIONS: SettingsSection[] = [
  'appearance',
  'branding',
  'quick-access',
  'modules',
  'security',
  'updates',
  'about',
];

export function isSettingsSection(value: string | null): value is SettingsSection {
  return value !== null && (SETTINGS_SECTIONS as string[]).includes(value);
}

export function SettingsMobileIndex({
  section,
  onSelect,
  themeName,
  pageTitle,
  moduleCount,
}: {
  section: SettingsSection | null;
  onSelect: (section: SettingsSection | null) => void;
  themeName: string;
  pageTitle: string;
  moduleCount: number;
}) {
  const items: Array<{
    id: SettingsSection;
    label: string;
    detail: string;
    Icon: typeof Palette;
  }> = [
    {
      id: 'appearance',
      label: 'Appearance',
      detail: `${themeName} theme`,
      Icon: Palette,
    },
    {
      id: 'branding',
      label: 'Branding',
      detail: pageTitle.trim() || 'ServerMon',
      Icon: Layout,
    },
    {
      id: 'quick-access',
      label: 'Quick Access',
      detail: 'Pinned shortcuts and dashboard links',
      Icon: Zap,
    },
    {
      id: 'modules',
      label: 'Modules',
      detail: `${moduleCount} active`,
      Icon: Box,
    },
    {
      id: 'security',
      label: 'Security & Access',
      detail: 'Passkeys, CLI tokens, and 2FA',
      Icon: Shield,
    },
    {
      id: 'updates',
      label: 'Updates & Services',
      detail: 'Uptime, service status, and auto-updates',
      Icon: RefreshCw,
    },
    {
      id: 'about',
      label: 'About',
      detail: 'Version, runtime, and update history',
      Icon: Info,
    },
  ];

  if (section) {
    return (
      <Button variant="ghost" className="min-h-11 px-1" onClick={() => onSelect(null)}>
        <ArrowLeft aria-hidden="true" className="size-4" /> All settings
      </Button>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
      {items.map(({ id, label, detail, Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() => onSelect(id)}
          className="flex min-h-16 w-full items-center gap-3 border-b border-border/60 px-3.5 py-2 text-left last:border-b-0 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Icon aria-hidden="true" className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{label}</span>
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">{detail}</span>
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </button>
      ))}
    </div>
  );
}
