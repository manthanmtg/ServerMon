'use client';

import { Shield } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import type { PortsSnapshot } from '../types';

export interface FirewallRulesCardProps {
  firewall: PortsSnapshot['firewall'];
}

export function FirewallRulesCard({ firewall }: FirewallRulesCardProps) {
  return (
    <Card className="border-border/60">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Shield className="w-4 h-4 text-primary" aria-hidden="true" />
            Firewall Rules
          </CardTitle>
          <div className="flex items-center gap-2">
            <Badge variant={firewall.enabled ? 'success' : 'warning'} className="text-[10px]">
              {firewall.enabled ? 'Active' : 'Inactive'}
            </Badge>
            <Badge variant="secondary" className="text-[10px]">
              {firewall.backend.toUpperCase()}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {firewall.rules.length === 0 ? (
          <div className="text-center text-muted-foreground py-8 text-sm">
            No firewall rules configured
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table aria-label="Firewall rules" className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-secondary/50">
                  <th
                    scope="col"
                    className="text-left font-medium text-muted-foreground px-4 py-2.5"
                  >
                    Rule
                  </th>
                  <th
                    scope="col"
                    className="text-left font-medium text-muted-foreground px-4 py-2.5"
                  >
                    Action
                  </th>
                  <th
                    scope="col"
                    className="text-left font-medium text-muted-foreground px-4 py-2.5"
                  >
                    Source
                  </th>
                </tr>
              </thead>
              <tbody>
                {firewall.rules.map((rule, i) => (
                  <tr
                    key={i}
                    className="border-b border-border/50 hover:bg-accent/30 transition-colors"
                  >
                    <td className="px-4 py-2.5 font-mono">{rule.port || rule.raw}</td>
                    <td className="px-4 py-2.5">
                      <Badge
                        variant={
                          rule.action.toLowerCase().includes('allow') ||
                          rule.action.toLowerCase().includes('accept')
                            ? 'success'
                            : 'destructive'
                        }
                        className="text-[10px]"
                      >
                        {rule.action}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{rule.source || 'Any'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
