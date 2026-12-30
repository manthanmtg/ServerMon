'use client';

import { useState } from 'react';
import { ChevronDown, Globe, Lock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { NginxSnapshot, NginxVirtualHost } from '../types';

function getDisplayVhostName(vhost: NginxVirtualHost): string {
  return (
    vhost.primaryServerName ?? vhost.serverNames.find((name) => name && name !== '_') ?? vhost.name
  );
}

function getSourceLabel(vhost: NginxVirtualHost): string {
  const source = vhost.sourcePath ?? vhost.filename;
  return vhost.sourceLine ? `${source}:${vhost.sourceLine}` : source;
}

function formatRedirect(code: number, target?: string): string {
  return target ? `${code} -> ${target}` : `${code}`;
}

export interface NginxVirtualHostsCardProps {
  virtualHosts: NginxVirtualHost[];
  source: NginxSnapshot['source'];
}

export function NginxVirtualHostsCard({ virtualHosts, source }: NginxVirtualHostsCardProps) {
  const [expandedVhost, setExpandedVhost] = useState<string | null>(null);

  return (
    <Card className="border-border/60">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Globe className="w-4 h-4 text-primary" />
            Virtual Hosts
          </CardTitle>
          <Badge variant={source === 'live' ? 'success' : 'warning'} className="text-[10px]">
            {source}
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        {virtualHosts.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">No virtual hosts found</p>
        ) : (
          <div className="space-y-3">
            {virtualHosts.map((vhost, index) => {
              const vhostKey = `${vhost.filename}::${vhost.name}`;
              const displayName = getDisplayVhostName(vhost);
              const detailsId = `nginx-vhost-details-${index}`;
              const isExpanded = expandedVhost === vhostKey;
              return (
                <div key={vhostKey} className="rounded-lg border border-border/60 overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-controls={detailsId}
                    onClick={() => setExpandedVhost(isExpanded ? null : vhostKey)}
                    className="w-full min-h-[44px] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between hover:bg-accent/30 transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Globe className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium break-all">{displayName}</p>
                        <p className="text-xs text-muted-foreground break-all">
                          {vhost.serverNames.join(', ') || 'No server names'}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:justify-end shrink-0">
                      {vhost.wildcard && (
                        <Badge variant="outline" className="text-[10px]">
                          Wildcard
                        </Badge>
                      )}
                      {vhost.sslEnabled && (
                        <Badge variant="warning" className="text-[10px]">
                          <Lock className="w-2.5 h-2.5 mr-1" aria-hidden="true" />
                          SSL
                        </Badge>
                      )}
                      <Badge
                        variant={vhost.enabled ? 'success' : 'secondary'}
                        className="text-[10px]"
                      >
                        {vhost.enabled ? 'Enabled' : 'Disabled'}
                      </Badge>
                      {vhost.loaded && (
                        <Badge variant="success" className="text-[10px]">
                          Loaded
                        </Badge>
                      )}
                      {vhost.managed && (
                        <Badge variant="outline" className="text-[10px]">
                          Managed
                        </Badge>
                      )}
                      <ChevronDown
                        className={cn(
                          'w-4 h-4 text-muted-foreground shrink-0 transition-transform duration-200',
                          isExpanded && 'rotate-180'
                        )}
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                  {isExpanded && (
                    <div
                      id={detailsId}
                      className="border-t border-border/60 p-4 bg-secondary/30 space-y-2 text-xs"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <span className="text-muted-foreground">Hostnames:</span>{' '}
                          <span className="font-mono break-all">
                            {vhost.serverNames.join(', ') || 'N/A'}
                          </span>
                        </div>
                        <div>
                          <span className="text-muted-foreground">Listen:</span>{' '}
                          <span className="font-medium">
                            {vhost.listenPorts.join(', ') || 'N/A'}
                          </span>
                        </div>
                        <div>
                          <span className="text-muted-foreground">Root:</span>{' '}
                          <span className="font-mono">{vhost.root || 'N/A'}</span>
                        </div>
                        {vhost.proxyPass && (
                          <div>
                            <span className="text-muted-foreground">Proxy Pass:</span>{' '}
                            <span className="font-mono">{vhost.proxyPass}</span>
                          </div>
                        )}
                        <div>
                          <span className="text-muted-foreground">Source:</span>{' '}
                          <span className="font-mono break-all">{getSourceLabel(vhost)}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground">File:</span>{' '}
                          <span className="font-mono">{vhost.filename}</span>
                        </div>
                      </div>
                      {vhost.tls?.certificate && (
                        <div>
                          <span className="text-muted-foreground">TLS certificate:</span>{' '}
                          <span className="font-mono break-all">{vhost.tls.certificate}</span>
                        </div>
                      )}
                      {vhost.tls?.certificateKey && (
                        <div>
                          <span className="text-muted-foreground">TLS key:</span>{' '}
                          <span className="font-mono break-all">{vhost.tls.certificateKey}</span>
                        </div>
                      )}
                      {vhost.tls?.certbotManaged && (
                        <div>
                          <span className="text-muted-foreground">Certificate manager:</span>{' '}
                          <span className="font-medium">Certbot</span>
                        </div>
                      )}
                      {vhost.redirects && vhost.redirects.length > 0 && (
                        <div>
                          <span className="text-muted-foreground">Redirects:</span>{' '}
                          <span className="font-mono break-all">
                            {vhost.redirects
                              .map((redirect) => formatRedirect(redirect.code, redirect.target))
                              .join(', ')}
                          </span>
                        </div>
                      )}
                      {vhost.locations && vhost.locations.length > 0 && (
                        <div>
                          <span className="text-muted-foreground">Locations:</span>{' '}
                          <span className="font-mono break-all">
                            {vhost.locations
                              .map((location) =>
                                location.proxyPass
                                  ? `${location.path} -> ${location.proxyPass}`
                                  : location.path
                              )
                              .join(', ')}
                          </span>
                        </div>
                      )}
                      {vhost.warnings && vhost.warnings.length > 0 && (
                        <div>
                          <span className="text-muted-foreground">Warnings:</span>{' '}
                          <span className="font-mono break-all">{vhost.warnings.join(', ')}</span>
                        </div>
                      )}
                      {vhost.raw && (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-muted-foreground hover:text-foreground text-[11px]">
                            View config
                          </summary>
                          <pre className="mt-2 p-3 rounded bg-background border border-border text-[11px] font-mono whitespace-pre-wrap max-h-64 overflow-y-auto">
                            {vhost.raw}
                          </pre>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
