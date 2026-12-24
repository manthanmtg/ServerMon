'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, GripVertical, Zap, Settings, type LucideIcon } from 'lucide-react';
import { motion } from 'framer-motion';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/components/ui/toast';
import { resilientFetch } from '@/lib/fetch-utils';
import { type QuickAccessItem } from '@/components/layout/QuickAccessBar';
import { navGroups } from '@/components/layout/navigation';

interface ModuleDef {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  iconKey: string;
}

const ICON_KEY_BY_HREF: Record<string, string> = {
  '/dashboard': 'LayoutDashboard',
  '/fleet': 'ServerCog',
  '/fleet/setup': 'Cog',
  '/fleet/endpoint-runner': 'Zap',
  '/fleet/alerts': 'Bell',
  '/terminal': 'Terminal',
  '/processes': 'Monitor',
  '/logs': 'Activity',
  '/file-browser': 'FolderTree',
  '/disk': 'HardDrive',
  '/network': 'Activity',
  '/updates': 'Package',
  '/docker': 'Container',
  '/services': 'Cog',
  '/ai-agents': 'Bot',
  '/ai-runner': 'Zap',
  '/crons': 'Clock',
  '/ports': 'Cable',
  '/hardware': 'Cpu',
  '/certificates': 'ShieldCheck',
  '/nginx': 'Server',
  '/security': 'Shield',
  '/users': 'Users',
  '/memory': 'Brain',
  '/endpoints': 'Waypoints',
  '/self-service': 'Zap',
  '/apps': 'Boxes',
  '/env-vars': 'KeyRound',
};

function quickAccessIdFromHref(href: string): string {
  return href.replace(/^\/+/, '').replaceAll('/', '-') || 'dashboard';
}

const allModules: ModuleDef[] = navGroups.flatMap((group) =>
  group.items.map((item) => ({
    id: quickAccessIdFromHref(item.href),
    label: item.label,
    href: item.href,
    icon: item.icon,
    iconKey: ICON_KEY_BY_HREF[item.href] ?? item.label,
  }))
);

const MODULE_BY_ID = new Map(allModules.map((moduleDef) => [moduleDef.id, moduleDef]));
const MotionRow = motion.create('div');
const MotionSpan = motion.create('span');

export default function QuickAccessSettings() {
  const { toast } = useToast();
  const [enabledIds, setEnabledIds] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [announcement, setAnnouncement] = useState('');

  // Drag-to-reorder state
  const dragIndex = useRef<number | null>(null);

  useEffect(() => {
    resilientFetch('/api/settings/quick-access', { timeout: 5000 })
      .then((r) => r.json())
      .then((data: { items?: QuickAccessItem[] }) => {
        setEnabledIds((data.items ?? []).map((i) => i.id));
        setIsLoading(false);
      })
      .catch(() => setIsLoading(false));
  }, []);

  const enabledModules = useMemo(
    () =>
      enabledIds.map((id) => MODULE_BY_ID.get(id)).filter((m): m is ModuleDef => m !== undefined),
    [enabledIds]
  );

  const disabledModules = useMemo(() => {
    const enabledSet = new Set(enabledIds);
    return allModules.filter((m) => !enabledSet.has(m.id));
  }, [enabledIds]);

  const toggleModule = useCallback((id: string, enabled: boolean) => {
    setEnabledIds((prev) => {
      if (enabled) return [...prev, id];
      return prev.filter((x) => x !== id);
    });
  }, []);

  const moveModule = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= enabledModules.length) return;
    const current = enabledModules[index];
    const neighbor = enabledModules[target];
    setEnabledIds((prev) => {
      const next = [...prev];
      const from = next.indexOf(current.id);
      const to = next.indexOf(neighbor.id);
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
    setAnnouncement(
      `${current.label} moved to position ${target + 1} of ${enabledModules.length}.`
    );
  };

  const handleDragStart = useCallback((index: number) => {
    dragIndex.current = index;
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    const src = dragIndex.current;
    if (src === null || src === targetIndex) return;
    setEnabledIds((prev) => {
      const next = [...prev];
      const [removed] = next.splice(src, 1);
      next.splice(targetIndex, 0, removed);
      return next;
    });
    dragIndex.current = targetIndex;
  }, []);

  const handleDragEnd = useCallback(() => {
    dragIndex.current = null;
  }, []);

  const handleSave = useCallback(async () => {
    setIsSaving(true);
    try {
      const items: QuickAccessItem[] = enabledIds
        .map((id) => {
          const mod = MODULE_BY_ID.get(id);
          if (!mod) return null;
          return { id: mod.id, href: mod.href, label: mod.label, icon: mod.iconKey };
        })
        .filter((x): x is QuickAccessItem => x !== null);

      const res = await resilientFetch('/api/settings/quick-access', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
        timeout: 5000,
      });

      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? 'Failed to save');
      }

      toast({
        title: 'Quick Access Saved',
        description: 'Bar updated successfully.',
        variant: 'success',
      });
    } catch (err) {
      toast({
        title: 'Save Failed',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
    }
  }, [enabledIds, toast]);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-primary/10">
            <Zap className="w-4 h-4 text-primary" />
          </div>
          <div>
            <CardTitle className="text-base">Quick Access</CardTitle>
            <CardDescription>Pin module shortcuts to the sticky top bar</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Live preview */}
        <div>
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
            Preview
          </p>
          <div className="h-12 rounded-xl bg-background/60 backdrop-blur-md border border-border/50 flex items-center px-3 gap-1 overflow-x-auto scrollbar-none">
            {enabledModules.length === 0 ? (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Settings className="w-3.5 h-3.5 shrink-0" />
                Pin modules in Settings →
              </span>
            ) : (
              enabledModules.map((mod) => (
                <MotionSpan
                  key={mod.id}
                  whileHover={{ y: -1, scale: 1.01 }}
                  transition={{ type: 'spring', stiffness: 250, damping: 18 }}
                  className="flex items-center gap-1.5 px-3 h-11 sm:h-8 rounded-full text-xs font-medium bg-accent text-foreground whitespace-nowrap shrink-0"
                >
                  <mod.icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">{mod.label}</span>
                </MotionSpan>
              ))
            )}
          </div>
        </div>

        <p className="sr-only" role="status" aria-live="polite">
          {announcement}
        </p>

        {/* Enabled list (draggable) */}
        {isLoading ? (
          <div className="space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-11 rounded-lg bg-muted animate-pulse" />
            ))}
          </div>
        ) : (
          <>
            {enabledModules.length > 0 && (
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
                  Pinned — drag or use the move buttons to reorder
                </p>
                <div className="space-y-1">
                  {enabledModules.map((mod, idx) => (
                    <MotionRow
                      key={mod.id}
                      draggable
                      onDragStart={() => handleDragStart(idx)}
                      onDragOver={(e) => handleDragOver(e, idx)}
                      onDragEnd={handleDragEnd}
                      whileHover={{ y: -1 }}
                      transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-primary/5 border border-primary/20 cursor-grab active:cursor-grabbing min-h-[44px] group"
                    >
                      <GripVertical className="w-4 h-4 text-muted-foreground/50 group-hover:text-muted-foreground shrink-0 transition-colors" />
                      <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
                        <mod.icon className="w-3.5 h-3.5 text-primary" />
                      </div>
                      <span className="flex-1 text-sm font-medium text-foreground">
                        {mod.label}
                      </span>
                      {([-1, 1] as const).map((direction) => (
                        <button
                          key={direction}
                          type="button"
                          aria-label={`Move ${mod.label} ${direction === -1 ? 'up' : 'down'}`}
                          aria-disabled={
                            direction === -1 ? idx === 0 : idx === enabledModules.length - 1
                          }
                          onClick={() => moveModule(idx, direction)}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded text-muted-foreground hover:text-foreground aria-disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {direction === -1 ? (
                            <ArrowUp aria-hidden="true" className="w-4 h-4" />
                          ) : (
                            <ArrowDown aria-hidden="true" className="w-4 h-4" />
                          )}
                        </button>
                      ))}
                      <button
                        onClick={() => toggleModule(mod.id, false)}
                        className="text-xs text-muted-foreground hover:text-destructive transition-colors px-2 py-1 rounded min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        aria-label={`Remove ${mod.label}`}
                      >
                        Remove
                      </button>
                    </MotionRow>
                  ))}
                </div>
              </div>
            )}

            {disabledModules.length > 0 && (
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
                  Available — click to pin
                </p>
                <div className="space-y-1">
                  {disabledModules.map((mod) => (
                    <MotionRow
                      key={mod.id}
                      whileHover={{ y: -1 }}
                      transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-accent transition-colors min-h-[44px]"
                    >
                      <div className="w-7 h-7 rounded-md bg-secondary flex items-center justify-center shrink-0">
                        <mod.icon className="w-3.5 h-3.5 text-muted-foreground" />
                      </div>
                      <span className="flex-1 text-sm text-muted-foreground">{mod.label}</span>
                      <button
                        onClick={() => toggleModule(mod.id, true)}
                        className="text-xs text-primary hover:text-primary/80 font-medium transition-colors px-2 py-1 rounded min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        aria-label={`Pin ${mod.label}`}
                      >
                        Pin
                      </button>
                    </MotionRow>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        <button
          onClick={handleSave}
          disabled={isSaving}
          className="w-full h-11 flex items-center justify-center gap-2 bg-primary text-primary-foreground rounded-xl text-sm font-bold shadow-lg shadow-primary/20 hover:shadow-primary/30 transition-all disabled:opacity-50"
        >
          {isSaving ? (
            <>
              <span className="w-4 h-4 rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground animate-spin" />
              Saving…
            </>
          ) : (
            'Save Quick Access'
          )}
        </button>

        <p className="text-xs text-muted-foreground text-center">
          Changes take effect immediately.{' '}
          <Link href="/settings" className="text-primary hover:underline">
            Manage all settings
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
