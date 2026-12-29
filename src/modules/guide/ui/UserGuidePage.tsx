'use client';

import React, { ChangeEvent, useCallback, useMemo, useState } from 'react';
import {
  BookOpen,
  Search,
  ChevronRight,
  Info,
  Compass,
  Terminal,
  Activity,
  FolderTree,
  HardDrive,
  Container,
  LayoutDashboard,
  Package,
  Cog,
  Bot,
  Clock,
  Cable,
  Cpu,
  ShieldCheck,
  Server,
  Shield,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { moduleGuides } from '@/modules/guide-registry';
import { LucideIcon } from 'lucide-react';

const iconMap: Record<string, LucideIcon> = {
  Info,
  Compass,
  Terminal,
  Activity,
  FolderTree,
  HardDrive,
  Container,
  LayoutDashboard,
  Clock,
  Package,
  Cog,
  Bot,
  Cable,
  Cpu,
  ShieldCheck,
  Server,
  Shield,
};

const sidebarIconByModuleId: Record<string, LucideIcon> = {
  guide: BookOpen,
  dashboard: LayoutDashboard,
  terminal: Terminal,
  processes: Activity,
  logs: Activity,
  'file-browser': FolderTree,
  disk: HardDrive,
  network: Activity,
  updates: Package,
  docker: Container,
  services: Cog,
  'ai-agents': Bot,
  crons: Clock,
  ports: Cable,
  hardware: Cpu,
  certificates: ShieldCheck,
  nginx: Server,
  security: Shield,
};

export default function UserGuidePage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(
    moduleGuides[0]?.id || null
  );

  const normalizedSearchQuery = searchQuery.trim().toLowerCase();

  const filteredModules = useMemo(
    () =>
      moduleGuides.filter(
        (m) =>
          m.name.toLowerCase().includes(normalizedSearchQuery) ||
          m.guide.title.toLowerCase().includes(normalizedSearchQuery) ||
          m.guide.sections.some((s) => s.title.toLowerCase().includes(normalizedSearchQuery))
      ),
    [normalizedSearchQuery]
  );

  const hasSearchQuery = normalizedSearchQuery.length > 0;
  const visibleSelectedModule = useMemo(
    () =>
      filteredModules.find((module) => module.id === selectedModuleId) ??
      filteredModules[0] ??
      null,
    [filteredModules, selectedModuleId]
  );

  const handleSearchChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(event.target.value);
  }, []);

  const handleSelectModule = useCallback((moduleId: string) => {
    setSelectedModuleId(moduleId);
  }, []);

  return (
    <div className="flex flex-col gap-6 animate-fade-in pb-12">
      {/* Header Section */}
      <div className="flex flex-col gap-2">
        <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground flex items-center gap-3">
          <BookOpen className="w-7 h-7 sm:w-8 sm:h-8 text-primary shrink-0" aria-hidden="true" />
          Knowledge Center
        </h2>
        <p className="text-muted-foreground text-base sm:text-lg max-w-2xl">
          Everything you need to know about monitoring and managing your infrastructure with
          ServerMon.
        </p>
      </div>

      {/* Main Content Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6 lg:gap-8">
        {/* Sidebar Navigation */}
        <aside className="flex flex-col gap-4 min-w-0">
          <div className="relative">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search guides"
              placeholder="Search guides..."
              value={searchQuery}
              onChange={handleSearchChange}
              className="w-full min-h-[44px] pl-9 pr-4 py-2 bg-secondary/50 border border-border rounded-xl text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors font-medium"
            />
          </div>

          <div className="flex flex-col gap-1">
            <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest px-3 mb-2">
              Modules
            </p>
            {filteredModules.length > 0 ? (
              filteredModules.map((module) => {
                const Icon = sidebarIconByModuleId[module.id] ?? BookOpen;
                const isActive = visibleSelectedModule?.id === module.id;
                return (
                  <button
                    key={module.id}
                    type="button"
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => handleSelectModule(module.id)}
                    className={cn(
                      'flex items-center justify-between gap-2 min-h-[44px] px-3 py-2 rounded-xl text-sm font-medium text-left transition-all group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isActive
                        ? 'bg-primary text-primary-foreground shadow-lg shadow-primary/20'
                        : 'hover:bg-accent text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{module.name}</span>
                    </span>
                    <ChevronRight
                      className={cn(
                        'w-4 h-4 shrink-0 transition-transform',
                        isActive ? 'rotate-90' : 'group-hover:translate-x-0.5'
                      )}
                      aria-hidden="true"
                    />
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-6 text-sm text-muted-foreground break-words">
                {hasSearchQuery
                  ? `No guides match “${searchQuery.trim()}”.`
                  : 'No guide modules are available right now.'}
              </div>
            )}
          </div>
        </aside>

        {/* Guide Content */}
        <main className="min-w-0">
          {visibleSelectedModule ? (
            <div className="flex flex-col gap-6 sm:gap-8">
              <div className="p-5 sm:p-8 rounded-3xl bg-secondary/30 border border-border/50 relative overflow-hidden group">
                <div
                  className="absolute top-0 right-0 p-12 -mr-8 -mt-8 bg-primary/5 rounded-full blur-3xl group-hover:bg-primary/10 transition-colors pointer-events-none"
                  aria-hidden="true"
                />
                <div className="relative flex flex-col gap-3 sm:gap-4">
                  <h3 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-foreground break-words">
                    {visibleSelectedModule.guide.title}
                  </h3>
                  <p className="text-base sm:text-xl text-muted-foreground leading-relaxed max-w-3xl break-words">
                    {visibleSelectedModule.guide.description}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                {visibleSelectedModule.guide.sections.map((section, idx) => {
                  const IconComponent = iconMap[section.icon || 'Info'] || Info;
                  return (
                    <div
                      key={`${visibleSelectedModule.id}-${section.title}-${idx}`}
                      className="p-5 sm:p-6 rounded-2xl border border-border bg-card hover:shadow-xl hover:shadow-primary/5 transition-all duration-300 flex flex-col gap-4 group min-w-0"
                    >
                      <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary group-hover:scale-110 transition-transform shrink-0">
                        <IconComponent className="w-5 h-5 sm:w-6 sm:h-6" aria-hidden="true" />
                      </div>
                      <div className="flex flex-col gap-2 min-w-0">
                        <h4 className="text-base sm:text-lg font-bold text-foreground break-words">
                          {section.title}
                        </h4>
                        <p className="text-sm sm:text-base text-muted-foreground leading-relaxed whitespace-pre-wrap break-words">
                          {section.content}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="min-h-[260px] sm:h-[400px] p-6 rounded-3xl border border-dashed border-border flex flex-col items-center justify-center text-center text-muted-foreground gap-4">
              <BookOpen className="w-12 h-12 opacity-20" aria-hidden="true" />
              <p className="font-medium text-base sm:text-lg break-words max-w-full">
                {hasSearchQuery
                  ? `No guides match “${searchQuery.trim()}”.`
                  : 'Select a module to view its guide'}
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
