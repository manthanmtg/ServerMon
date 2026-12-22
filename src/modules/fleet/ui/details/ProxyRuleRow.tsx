'use client';

import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

const MotionCard = motion.create('div');

const PROXY_PROTOCOLS = ['tcp', 'http', 'https', 'udp', 'stcp', 'xtcp'] as const;

export interface ProxyRule {
  name: string;
  type: (typeof PROXY_PROTOCOLS)[number];
  subdomain?: string;
  localIp: string;
  localPort: number;
  remotePort?: number;
  customDomains?: string[];
  enabled: boolean;
  status?: string;
  lastError?: string;
}

export interface ProxyRuleRowProps {
  index: number;
  rule: ProxyRule;
  statusLabel: string;
  lastError?: string;
  onUpdate: (index: number, patch: Partial<ProxyRule>) => void;
  onRemove: (index: number) => void;
}

export function ProxyRuleRow({
  index,
  rule,
  statusLabel,
  lastError,
  onUpdate,
  onRemove,
}: ProxyRuleRowProps) {
  const ruleNumber = index + 1;

  return (
    <MotionCard
      whileHover={{ y: -1 }}
      whileTap={{ y: 0 }}
      transition={{ type: 'spring', stiffness: 280, damping: 24, mass: 0.5 }}
      className="rounded border border-border p-2 space-y-2 transition-all duration-200 hover:border-primary/50 hover:bg-card/50 hover:shadow-sm"
      data-testid={`proxy-rule-${index}`}
    >
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
          <span>Name</span>
          <Input
            value={rule.name}
            onChange={(e) => onUpdate(index, { name: e.target.value })}
            placeholder="name"
            aria-label={`Rule ${ruleNumber} name`}
          />
        </label>
        <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
          <span>Protocol</span>
          <select
            value={rule.type}
            onChange={(e) => onUpdate(index, { type: e.target.value as ProxyRule['type'] })}
            aria-label={`Rule ${ruleNumber} type`}
            className="h-10 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {PROXY_PROTOCOLS.map((protocol) => (
              <option key={protocol} value={protocol}>
                {protocol}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
          <span>Local IP</span>
          <Input
            value={rule.localIp}
            onChange={(e) => onUpdate(index, { localIp: e.target.value })}
            placeholder="127.0.0.1"
            aria-label={`Rule ${ruleNumber} local IP`}
          />
        </label>
        <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
          <span>Local port</span>
          <Input
            type="number"
            value={rule.localPort}
            onChange={(e) => onUpdate(index, { localPort: Number(e.target.value) })}
            placeholder="local port"
            aria-label={`Rule ${ruleNumber} local port`}
          />
        </label>
        <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
          <span>Remote port</span>
          <Input
            type="number"
            value={rule.remotePort ?? ''}
            onChange={(e) =>
              onUpdate(index, {
                remotePort: e.target.value ? Number(e.target.value) : undefined,
              })
            }
            placeholder="remote port"
            aria-label={`Rule ${ruleNumber} remote port`}
          />
        </label>
        <div className="grid">
          <label className="min-w-0 space-y-1 text-xs text-muted-foreground">
            <span>Subdomain</span>
            <Input
              value={rule.subdomain ?? ''}
              onChange={(e) => onUpdate(index, { subdomain: e.target.value })}
              placeholder="subdomain"
              aria-label={`Rule ${ruleNumber} subdomain`}
            />
          </label>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={rule.enabled}
              onChange={(e) => onUpdate(index, { enabled: e.target.checked })}
              aria-label={`Rule ${ruleNumber} enabled`}
            />
            Enabled
          </label>
          <Badge variant="outline">{statusLabel}</Badge>
          {lastError && <span className="text-destructive">{lastError}</span>}
        </div>
        <Button
          variant="outline"
          type="button"
          onClick={() => onRemove(index)}
          aria-label={`Remove rule ${ruleNumber}`}
          className="hover:bg-destructive/10 focus-visible:ring-destructive/40 active:translate-y-px"
        >
          Remove
        </Button>
      </div>
    </MotionCard>
  );
}
