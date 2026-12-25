'use client';

import { useMemo, useState } from 'react';
import { Cable, AlertTriangle, LoaderCircle, Radio, Server } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import type { PortsSnapshot } from '../types';
import { useSharedJsonPollingQuery } from '@/lib/polling/useSharedJsonPollingQuery';
import { PortAvailabilityChecker } from './PortAvailabilityChecker';
import { ListeningPortsTable, WELL_KNOWN_PORTS, type ProtocolFilter } from './ListeningPortsTable';
import { FirewallRulesCard } from './FirewallRulesCard';

type ListeningPort = PortsSnapshot['listening'][number];

type SearchableListeningPort = ListeningPort & {
  processLower: string;
  addressLower: string;
  userLower: string;
  stateLower: string;
  protocolLower: string;
  wellKnownLower: string;
  pidText: string;
};

export function getFilteredListeningPorts(
  listening: ReadonlyArray<ListeningPort | SearchableListeningPort>,
  protocolFilter: ProtocolFilter,
  query: string
): ListeningPort[] {
  return listening
    .filter((entry) => {
      const protocolLower =
        'protocolLower' in entry ? entry.protocolLower : entry.protocol.toLowerCase();
      if (protocolFilter === 'tcp' && !protocolLower.startsWith('tcp')) return false;
      if (protocolFilter === 'udp' && !protocolLower.startsWith('udp')) return false;
      if (!query) return true;
      const processLower =
        'processLower' in entry ? entry.processLower : entry.process.toLowerCase();
      const addressLower =
        'addressLower' in entry ? entry.addressLower : entry.address.toLowerCase();
      const userLower = 'userLower' in entry ? entry.userLower : entry.user.toLowerCase();
      const stateLower = 'stateLower' in entry ? entry.stateLower : entry.state.toLowerCase();
      const wellKnownLower =
        'wellKnownLower' in entry
          ? entry.wellKnownLower
          : (WELL_KNOWN_PORTS[entry.port] || '').toLowerCase();
      const pidText = 'pidText' in entry ? entry.pidText : String(entry.pid ?? '');

      return (
        entry.port.toString().includes(query) ||
        processLower.includes(query) ||
        addressLower.includes(query) ||
        userLower.includes(query) ||
        stateLower.includes(query) ||
        pidText.includes(query) ||
        wellKnownLower.includes(query)
      );
    })
    .sort((left, right) => left.port - right.port);
}

function buildSearchableListeningPorts(listening: ListeningPort[]): SearchableListeningPort[] {
  return listening.map((port) => ({
    ...port,
    processLower: port.process.toLowerCase(),
    addressLower: port.address.toLowerCase(),
    userLower: port.user.toLowerCase(),
    stateLower: port.state.toLowerCase(),
    protocolLower: port.protocol.toLowerCase(),
    wellKnownLower: (WELL_KNOWN_PORTS[port.port] || '').toLowerCase(),
    pidText: String(port.pid ?? ''),
  }));
}

export default function PortsPage() {
  const {
    data: snapshot,
    loading,
    error,
    refresh,
  } = useSharedJsonPollingQuery<PortsSnapshot>({
    key: 'ports:list',
    url: '/api/modules/ports',
    intervalMs: 10_000,
    staleTimeMs: 0,
  });
  const loadError = error ? 'Unable to load ports data. Please try again.' : null;
  const [search, setSearch] = useState('');
  const [protocolFilter, setProtocolFilter] = useState<ProtocolFilter>('all');

  const preparedListening = useMemo(
    () => buildSearchableListeningPorts(snapshot?.listening ?? []),
    [snapshot?.listening]
  );
  const normalizedSearch = useMemo(() => search.trim().toLowerCase(), [search]);

  const filtered = useMemo(
    () => getFilteredListeningPorts(preparedListening, protocolFilter, normalizedSearch),
    [preparedListening, protocolFilter, normalizedSearch]
  );

  if (loading && !snapshot) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 py-24 text-muted-foreground"
      >
        <LoaderCircle aria-hidden="true" className="h-6 w-6 animate-spin text-primary" />
        <span>Loading ports…</span>
      </div>
    );
  }

  if (loadError && !snapshot) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="border rounded-lg p-6 bg-destructive/10 border-destructive/30 text-center max-w-md">
          <AlertTriangle className="h-8 w-8 text-destructive mx-auto" />
          <p className="text-sm mt-3 text-destructive">{loadError}</p>
          <button
            type="button"
            onClick={() => void refresh()}
            className="mt-4 inline-flex h-11 min-h-[44px] items-center justify-center rounded-lg bg-destructive px-4 text-sm font-medium text-destructive-foreground"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <Radio className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{snapshot?.summary.totalListening ?? 0}</p>
                <p className="text-xs text-muted-foreground">Listening Ports</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
                <Server className="w-5 h-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold">{snapshot?.summary.tcpCount ?? 0}</p>
                <p className="text-xs text-muted-foreground">TCP Ports</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-warning/10 flex items-center justify-center">
                <Server className="w-5 h-5 text-warning" />
              </div>
              <div>
                <p className="text-2xl font-bold">{snapshot?.summary.udpCount ?? 0}</p>
                <p className="text-xs text-muted-foreground">UDP Ports</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-accent/50 flex items-center justify-center">
                <Cable className="w-5 h-5 text-foreground" />
              </div>
              <div>
                <p className="text-2xl font-bold">{snapshot?.summary.uniqueProcesses ?? 0}</p>
                <p className="text-xs text-muted-foreground">Processes</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <PortAvailabilityChecker />

      <ListeningPortsTable
        ports={filtered}
        search={search}
        onSearchChange={setSearch}
        protocolFilter={protocolFilter}
        onProtocolFilterChange={setProtocolFilter}
        onRefresh={() => void refresh()}
        loadError={loadError}
      />

      {snapshot?.firewall.available && <FirewallRulesCard firewall={snapshot.firewall} />}
    </div>
  );
}
