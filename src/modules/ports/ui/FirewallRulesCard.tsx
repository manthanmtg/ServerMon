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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Shield className="w-4 h-4 text-primary" aria-hidden="true" />
            Firewall Rules
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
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
          <div className="md:overflow-x-auto">
            <table aria-label="Firewall rules" className="w-full text-xs max-md:block">
              <thead className="max-md:sr-only">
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
              <tbody className="max-md:block max-md:divide-y max-md:divide-border/50">
                {firewall.rules.map((rule, i) => (
                  <tr
                    key={i}
                    className="border-b border-border/50 hover:bg-accent/30 transition-colors max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-2 max-md:border-b-0 max-md:p-3.5 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                  >
                    <td className="px-4 py-2.5 font-mono max-md:col-start-1 max-md:row-start-1 max-md:text-sm max-md:break-words">
                      {rule.port || rule.raw}
                    </td>
                    <td className="px-4 py-2.5 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end">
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
                    <td className="px-4 py-2.5 text-muted-foreground max-md:col-span-full max-md:row-start-2 max-md:break-all">
                      <span
                        aria-hidden="true"
                        className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                      >
                        Source
                      </span>
                      {rule.source || 'Any'}
                    </td>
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
