'use client';

import { Filter, Radio, RefreshCw, Search } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { ListeningPort } from '../types';

export type ProtocolFilter = 'all' | 'tcp' | 'udp';

export const WELL_KNOWN_PORTS: Record<number, string> = {
  21: 'FTP',
  22: 'SSH',
  25: 'SMTP',
  53: 'DNS',
  80: 'HTTP',
  110: 'POP3',
  143: 'IMAP',
  443: 'HTTPS',
  465: 'SMTPS',
  587: 'Submission',
  993: 'IMAPS',
  995: 'POP3S',
  3000: 'Dev Server',
  3306: 'MySQL',
  5432: 'PostgreSQL',
  5672: 'RabbitMQ',
  6379: 'Redis',
  8080: 'HTTP Alt',
  8443: 'HTTPS Alt',
  8912: 'ServerMon',
  9090: 'Prometheus',
  9200: 'Elasticsearch',
  27017: 'MongoDB',
};

export interface ListeningPortsTableProps {
  ports: ListeningPort[];
  search: string;
  onSearchChange: (value: string) => void;
  protocolFilter: ProtocolFilter;
  onProtocolFilterChange: (filter: ProtocolFilter) => void;
  onRefresh: () => void;
  loadError: string | null;
}

export function ListeningPortsTable({
  ports,
  search,
  onSearchChange,
  protocolFilter,
  onProtocolFilterChange,
  onRefresh,
  loadError,
}: ListeningPortsTableProps) {
  return (
    <Card className="border-border/60">
      <CardHeader className="pb-3">
        {loadError && (
          <div
            role="status"
            aria-live="polite"
            className="mb-3 rounded-md bg-warning/10 border border-warning/30 px-3 py-2 text-xs text-warning"
          >
            {loadError}
          </div>
        )}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Radio className="w-4 h-4 text-primary" />
            Listening Ports
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                aria-label="Search listening ports"
                placeholder="Search ports..."
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                className="h-11 pl-9 pr-3 w-48 bg-secondary border border-border rounded-lg text-xs text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <div
              role="group"
              aria-label="Filter by protocol"
              className="flex items-center gap-1 text-xs"
            >
              <Filter aria-hidden="true" className="w-3 h-3 text-muted-foreground" />
              {(['all', 'tcp', 'udp'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => onProtocolFilterChange(f)}
                  aria-pressed={protocolFilter === f}
                  className={cn(
                    'min-h-[44px] min-w-[44px] px-2 py-1 rounded text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                    protocolFilter === f
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                  )}
                >
                  {f.toUpperCase()}
                </button>
              ))}
            </div>
            <button
              onClick={onRefresh}
              className="h-11 w-11 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              title="Refresh"
              aria-label="Refresh listening ports"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div className="md:overflow-x-auto">
          <table aria-label="Listening ports" className="w-full text-xs max-md:block">
            <thead className="max-md:sr-only">
              <tr className="border-b border-border bg-secondary/50">
                <th scope="col" className="text-left font-medium text-muted-foreground px-4 py-2.5">
                  Port
                </th>
                <th scope="col" className="text-left font-medium text-muted-foreground px-4 py-2.5">
                  Service
                </th>
                <th scope="col" className="text-left font-medium text-muted-foreground px-4 py-2.5">
                  Protocol
                </th>
                <th scope="col" className="text-left font-medium text-muted-foreground px-4 py-2.5">
                  Address
                </th>
                <th scope="col" className="text-left font-medium text-muted-foreground px-4 py-2.5">
                  Process
                </th>
                <th scope="col" className="text-left font-medium text-muted-foreground px-4 py-2.5">
                  PID
                </th>
                <th scope="col" className="text-left font-medium text-muted-foreground px-4 py-2.5">
                  User
                </th>
                <th scope="col" className="text-left font-medium text-muted-foreground px-4 py-2.5">
                  State
                </th>
              </tr>
            </thead>
            <tbody className="max-md:block max-md:divide-y max-md:divide-border/50">
              {ports.length === 0 ? (
                <tr className="max-md:block">
                  <td colSpan={8} className="text-center text-muted-foreground py-8 max-md:block">
                    No ports found matching filters
                  </td>
                </tr>
              ) : (
                ports.map((p, i) => {
                  const service = WELL_KNOWN_PORTS[p.port];
                  return (
                    <tr
                      key={`${p.protocol}-${p.port}-${p.address}-${i}`}
                      className="border-b border-border/50 hover:bg-accent/30 transition-colors max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-2 max-md:border-b-0 max-md:p-3.5 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                    >
                      <td className="px-4 py-2.5 font-mono font-semibold max-md:col-start-1 max-md:row-start-1 max-md:text-sm">
                        {p.port}
                      </td>
                      <td
                        className={cn(
                          'px-4 py-2.5 max-md:col-start-2 max-md:row-start-2 max-md:justify-self-end',
                          !service && 'max-md:hidden'
                        )}
                      >
                        {service ? (
                          <Badge variant="secondary" className="text-[10px]">
                            {service}
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end">
                        <Badge
                          variant={p.protocol.startsWith('tcp') ? 'success' : 'warning'}
                          className="text-[10px]"
                        >
                          {p.protocol.toUpperCase()}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-muted-foreground max-md:col-start-1 max-md:row-start-3 max-md:break-all">
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block font-sans text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          Address
                        </span>
                        {p.address || '*'}
                      </td>
                      <td
                        className={cn(
                          'px-4 py-2.5 font-medium max-md:col-start-1 max-md:row-start-2 max-md:break-all',
                          !service && 'max-md:col-span-full'
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          Process
                        </span>
                        {p.process || '-'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-muted-foreground max-md:col-start-2 max-md:row-start-4 max-md:text-right">
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block font-sans text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          PID
                        </span>
                        {p.pid ?? '-'}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground max-md:col-start-1 max-md:row-start-4 max-md:break-all">
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          User
                        </span>
                        {p.user || '-'}
                      </td>
                      <td className="px-4 py-2.5 max-md:col-start-2 max-md:row-start-3 max-md:justify-self-end">
                        <Badge variant="secondary" className="text-[10px]">
                          {p.state}
                        </Badge>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
