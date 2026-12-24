'use client';

import { useMemo, useState } from 'react';
import { Bot, PackageCheck, RefreshCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { sortAgentToolCards, type AgentToolCardModel } from '@/lib/ai-agents/tool-catalog';
import { cn } from '@/lib/utils';
import type { AgentSession, AgentType, AgentsSnapshot } from '../../types';
import { agentIcons } from '../constants';
import { ToolModal } from './ToolModal';

const EMPTY_SESSIONS: AgentSession[] = [];

export function buildToolSessionsByType(
  snapshot: AgentsSnapshot | null
): Map<AgentType, AgentSession[]> {
  const sessionsByType = new Map<AgentType, AgentSession[]>();

  for (const session of [...(snapshot?.sessions ?? []), ...(snapshot?.pastSessions ?? [])]) {
    const sessions = sessionsByType.get(session.agent.type);
    if (sessions) {
      sessions.push(session);
    } else {
      sessionsByType.set(session.agent.type, [session]);
    }
  }

  return sessionsByType;
}

function latestModel(sessions: AgentSession[], fallback: string): string {
  return sessions.find((session) => session.agent.model)?.agent.model ?? fallback;
}

function statusLabel(tool: AgentToolCardModel): string {
  if (tool.cardStatus === 'adapter') return 'adapter';
  if (tool.cardStatus === 'update-available') return 'update available';
  if (tool.sessionCount > 0) return `${tool.sessionCount} seen`;
  if (tool.installed) return 'installed';
  return 'not installed';
}

export function buildToolCatalogSummary(
  cards: AgentToolCardModel[],
  selectedType: AgentType | null
): {
  selectedTool: AgentToolCardModel | null;
  installedToolCount: number;
  configuredToolCount: number;
  updateCount: number;
} {
  let selectedTool: AgentToolCardModel | null = null;
  let installedToolCount = 0;
  let configuredToolCount = 0;
  let updateCount = 0;

  for (const tool of cards) {
    if (tool.type === selectedType) selectedTool = tool;
    if (tool.command && tool.installed) installedToolCount += 1;
    if (tool.observed) configuredToolCount += 1;
    if (tool.cardStatus === 'update-available') updateCount += 1;
  }

  return { selectedTool, installedToolCount, configuredToolCount, updateCount };
}

export function ToolsPanel({ snapshot }: { snapshot: AgentsSnapshot | null }) {
  const [selectedType, setSelectedType] = useState<AgentType | null>(null);

  const sessionsByType = useMemo(() => buildToolSessionsByType(snapshot), [snapshot]);

  const sessionCounts = useMemo(() => {
    const counts = new Map<AgentType, number>();
    for (const [type, sessions] of sessionsByType) {
      counts.set(type, sessions.length);
    }
    return counts;
  }, [sessionsByType]);

  const cards = useMemo(
    () => sortAgentToolCards({ statuses: snapshot?.tools ?? [], sessionCounts }),
    [snapshot, sessionCounts]
  );

  const { selectedTool, installedToolCount, configuredToolCount, updateCount } = useMemo(
    () => buildToolCatalogSummary(cards, selectedType),
    [cards, selectedType]
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <ToolMetric label="Installed tools" value={installedToolCount} icon="package" />
        <ToolMetric label="Configured tools" value={configuredToolCount} icon="bot" />
        <ToolMetric label="Updates available" value={updateCount} icon="refresh" />
      </div>

      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold">Tool Catalog</h2>
          <p className="text-sm text-muted-foreground">
            Manage detected agent tools, updates, capabilities, and recent usage.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {cards.map((tool) => (
            <ToolCard
              key={tool.type}
              tool={tool}
              sessions={sessionsByType.get(tool.type) ?? EMPTY_SESSIONS}
              onOpen={() => setSelectedType(tool.type)}
            />
          ))}
        </div>
      </section>

      {selectedTool ? (
        <ToolModal
          tool={selectedTool}
          sessions={sessionsByType.get(selectedTool.type) ?? EMPTY_SESSIONS}
          status={selectedTool.status}
          statusLabel={statusLabel(selectedTool)}
          onClose={() => setSelectedType(null)}
        />
      ) : null}
    </div>
  );
}

function ToolMetric({
  label,
  value,
  icon,
}: {
  label: string;
  value: number;
  icon: 'bot' | 'package' | 'refresh';
}) {
  const Icon = icon === 'package' ? PackageCheck : icon === 'refresh' ? RefreshCcw : Bot;
  return (
    <Card className="border-border/60">
      <CardContent className="p-4 flex items-center gap-3">
        <div className="h-9 w-9 rounded-lg bg-secondary flex items-center justify-center">
          <Icon className="h-4 w-4" />
        </div>
        <div>
          <p className="text-xl font-bold leading-none">{value}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function ToolCard({
  tool,
  sessions,
  onOpen,
}: {
  tool: AgentToolCardModel;
  sessions: AgentSession[];
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'text-left rounded-xl border p-4 min-h-[190px] transition-colors bg-card hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        tool.cardStatus === 'not-installed' && 'bg-muted/30 text-muted-foreground',
        tool.cardStatus === 'update-available' && 'border-primary shadow-sm',
        tool.cardStatus !== 'update-available' && 'border-border'
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={cn(
              'h-10 w-10 shrink-0 rounded-lg text-sm font-bold flex items-center justify-center',
              tool.installed ? 'bg-secondary' : 'bg-primary/10 text-primary'
            )}
          >
            {agentIcons[tool.type]}
          </div>
          <div className="min-w-0">
            <h3 className="font-semibold">{tool.name}</h3>
            <p className="text-xs text-muted-foreground truncate">
              {latestModel(sessions, tool.status?.version ?? tool.defaultModel)}
            </p>
          </div>
        </div>
        <Badge
          variant={
            tool.cardStatus === 'update-available'
              ? 'default'
              : tool.installed
                ? 'secondary'
                : 'outline'
          }
        >
          {statusLabel(tool)}
        </Badge>
      </div>

      <p className="mt-3 text-sm text-muted-foreground line-clamp-3">{tool.description}</p>
      {tool.status?.latestVersion && tool.status.updateAvailable ? (
        <p className="mt-2 text-xs text-primary">
          Latest {tool.status.latestVersion}; installed {tool.status.version ?? 'unknown'}
        </p>
      ) : null}
      {!tool.installed && tool.command ? (
        <p className="mt-2 text-xs text-primary">Install or expose `{tool.command}` on PATH.</p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {tool.capabilities.slice(0, 3).map((capability) => (
          <Badge key={capability} variant="outline">
            {capability}
          </Badge>
        ))}
      </div>
    </button>
  );
}
