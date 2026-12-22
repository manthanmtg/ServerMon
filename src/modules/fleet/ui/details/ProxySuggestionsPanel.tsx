'use client';

import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

const MotionCard = motion.create('div');

export interface ServerMonBridgeRouteCandidate {
  id: string;
  kind: 'servermon' | 'database' | 'app' | 'service';
  name: string;
  status: 'running' | 'stopped' | 'failed' | 'unknown';
  target: {
    localIp: string;
    localPort: number;
    protocol: 'http' | 'https' | 'tcp';
  };
  route: {
    eligible: boolean;
    proxyRuleName: string;
  };
  metadata?: {
    database?: {
      engine?: 'mongo' | 'postgres' | 'mysql';
    };
  };
}

export interface ProxySuggestionsPanelProps {
  suggestions: ServerMonBridgeRouteCandidate[];
  onAddSuggestion: (candidate: ServerMonBridgeRouteCandidate) => void;
}

export function ProxySuggestionsPanel({
  suggestions,
  onAddSuggestion,
}: ProxySuggestionsPanelProps) {
  if (suggestions.length === 0) return null;

  return (
    <section className="space-y-2 rounded border border-border bg-muted/20 p-3">
      <div>
        <h4 className="text-sm font-medium">Detected proxy candidates</h4>
        <p className="text-xs text-muted-foreground">
          Databases reported by the agent bridge can be added as raw TCP proxy rules.
        </p>
      </div>
      <div className="grid gap-2">
        {suggestions.map((candidate) => (
          <MotionCard
            whileHover={{ y: -1 }}
            whileTap={{ y: 0 }}
            key={candidate.id}
            transition={{ type: 'spring', stiffness: 300, damping: 22, mass: 0.5 }}
            className="flex flex-col gap-2 rounded border border-border bg-card p-2 transition-all duration-200 hover:border-primary/70 hover:bg-card/80 md:flex-row md:items-center md:justify-between"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{candidate.name}</span>
                {candidate.metadata?.database?.engine && (
                  <Badge variant="outline">{candidate.metadata.database.engine}</Badge>
                )}
              </div>
              <div className="font-mono text-xs text-muted-foreground">
                {candidate.target.localIp}:{candidate.target.localPort}
              </div>
            </div>
            <Button
              variant="outline"
              type="button"
              onClick={() => onAddSuggestion(candidate)}
              aria-label={`Add proxy for ${candidate.name}`}
              className="shrink-0"
            >
              Add proxy
            </Button>
          </MotionCard>
        ))}
      </div>
    </section>
  );
}
