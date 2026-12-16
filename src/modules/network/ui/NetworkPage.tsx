'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCcw, Terminal, ChevronDown } from 'lucide-react';
import { TrafficOverview } from './components/TrafficOverview';
import { Connections } from './components/Connections';
import { useToast } from '@/components/ui/toast';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type {
  NetworkSnapshot,
  NetworkSpeedtestOverview,
  NetworkSpeedtestScheduleInterval,
} from '../types';
import { SpeedtestHistoryModal } from './components/SpeedtestHistoryModal';
import { NetworkAlerts } from './components/NetworkAlerts';
import { SpeedtestCard, formatMbps, formatSpeedtestDate } from './components/SpeedtestCard';
import { NetworkDiagnosticsTerminal } from './components/NetworkDiagnosticsTerminal';

const NETWORK_REQUEST_TIMEOUT_MS = 5000;
const SPEEDTEST_OVERVIEW_TIMEOUT_MS = 8000;
const TRANSIENT_RETRY_STATUSES = [502, 503, 504];
// Allow for the host's 180s test plus CLI detection and persistence.
const SPEEDTEST_RUN_TIMEOUT_MS = 205_000;

type SpeedtestRunResponse = {
  status?: string;
  error?: string;
  downloadMbps?: number;
  uploadMbps?: number;
  pingMs?: number;
};

type ApiErrorPayload = {
  error?: string;
};

export default function NetworkPage() {
  const { toast } = useToast();
  const [snapshot, setSnapshot] = useState<NetworkSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshMs, setRefreshMs] = useState(5000);
  const [selectedIface, setSelectedIface] = useState<string>('all');
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [diagnosticsStarted, setDiagnosticsStarted] = useState(false);
  const [sessionId] = useState(() => `network-${crypto.randomUUID()}`);
  const [terminalCommand, setTerminalCommand] = useState('ip addr\n');
  const [speedtestOverview, setSpeedtestOverview] = useState<NetworkSpeedtestOverview | null>(null);
  const [speedtestLoading, setSpeedtestLoading] = useState(false);
  const [submittingTest, setSubmittingTest] = useState(false);
  const speedtestRunning = submittingTest || Boolean(speedtestOverview?.running);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [showSpeedtestHistory, setShowSpeedtestHistory] = useState(false);

  const loadSnapshot = useCallback(async () => {
    const response = await resilientFetch('/api/modules/network', {
      cache: 'no-store',
      timeout: NETWORK_REQUEST_TIMEOUT_MS,
      retries: 1,
      retryDelay: 300,
      retryOnStatuses: TRANSIENT_RETRY_STATUSES,
    });
    const data = await safeJson<(NetworkSnapshot & ApiErrorPayload) | ApiErrorPayload>(response);
    if (!response.ok) {
      throw new Error(data?.error || 'Failed to fetch network data');
    }
    if (!data || !('interfaces' in data))
      throw new Error('Network API returned an invalid response');
    setSnapshot(data);
  }, []);

  const loadSpeedtestOverview = useCallback(async () => {
    const response = await resilientFetch('/api/modules/network/speedtest', {
      cache: 'no-store',
      timeout: SPEEDTEST_OVERVIEW_TIMEOUT_MS,
      retries: 1,
      retryDelay: 300,
      retryOnStatuses: TRANSIENT_RETRY_STATUSES,
    });
    const data = await safeJson<(NetworkSpeedtestOverview & ApiErrorPayload) | ApiErrorPayload>(
      response
    );
    if (!response.ok) throw new Error(data?.error || 'Failed to fetch speedtest history');
    if (!data || !('settings' in data)) {
      throw new Error('Speedtest API returned an invalid response');
    }
    setSpeedtestOverview(data);
  }, []);

  const runSpeedtest = useCallback(async () => {
    setSubmittingTest(true);
    try {
      const response = await resilientFetch('/api/modules/network/speedtest', {
        method: 'POST',
        cache: 'no-store',
        timeout: SPEEDTEST_RUN_TIMEOUT_MS,
        retries: 1,
        retryDelay: 250,
        retryOnStatuses: TRANSIENT_RETRY_STATUSES,
      });
      const data = await safeJson<SpeedtestRunResponse>(response);
      if (!response.ok) {
        throw new Error(
          typeof data === 'object' && data !== null && typeof data.error === 'string'
            ? data.error
            : 'Failed to run speedtest'
        );
      }
      if (typeof data !== 'object' || data === null || typeof data.status !== 'string') {
        throw new Error('Speedtest API returned an invalid response');
      }
      if (data.status === 'failed') {
        toast({
          title: 'Speedtest failed',
          description: data.error || 'The speedtest command returned an error.',
          variant: 'destructive',
        });
      } else {
        toast({
          title: 'Speedtest complete',
          description: `${formatMbps(data.downloadMbps)} down, ${formatMbps(data.uploadMbps)} up`,
          variant: 'success',
        });
      }
    } catch (error) {
      toast({
        title: 'Speedtest failed',
        description: error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      await loadSpeedtestOverview().catch(() => {
        toast({ title: 'Could not refresh speedtest history', variant: 'destructive' });
      });
      setSubmittingTest(false);
    }
  }, [loadSpeedtestOverview, toast]);

  const updateSpeedtestSchedule = useCallback(
    async (scheduleInterval: NetworkSpeedtestScheduleInterval) => {
      setScheduleSaving(true);
      try {
        const response = await resilientFetch('/api/modules/network/speedtest', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          timeout: NETWORK_REQUEST_TIMEOUT_MS,
          retries: 1,
          retryDelay: 250,
          retryOnStatuses: TRANSIENT_RETRY_STATUSES,
          body: JSON.stringify({ scheduleInterval }),
        });
        const data = await safeJson<ApiErrorPayload>(response);
        if (!response.ok) {
          throw new Error(
            typeof data === 'object' && data !== null && typeof data.error === 'string'
              ? data.error
              : 'Failed to update speedtest schedule'
          );
        }
        await loadSpeedtestOverview();
      } catch (error) {
        toast({
          title: 'Schedule update failed',
          description: error instanceof Error ? error.message : 'Unknown error',
          variant: 'destructive',
        });
      } finally {
        setScheduleSaving(false);
      }
    },
    [loadSpeedtestOverview, toast]
  );

  useEffect(() => {
    let active = true;
    loadSnapshot()
      .catch((error: unknown) => {
        if (active) {
          toast({
            title: 'Network snapshot failed',
            description: error instanceof Error ? error.message : 'Unknown error',
            variant: 'destructive',
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const interval = window.setInterval(() => {
      loadSnapshot().catch(() => {});
    }, refreshMs);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [loadSnapshot, refreshMs, toast]);

  useEffect(() => {
    let active = true;
    setSpeedtestLoading(true);
    loadSpeedtestOverview()
      .catch((error: unknown) => {
        if (active) {
          toast({
            title: 'Speedtest history failed',
            description: error instanceof Error ? error.message : 'Unknown error',
            variant: 'destructive',
          });
        }
      })
      .finally(() => {
        if (active) setSpeedtestLoading(false);
      });

    const interval = window.setInterval(() => {
      loadSpeedtestOverview().catch(() => {});
    }, 60000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [loadSpeedtestOverview, toast]);

  const speedtestHistory = useMemo(() => speedtestOverview?.history ?? [], [speedtestOverview]);
  const speedtestChartData = useMemo(
    () =>
      [...speedtestHistory]
        .reverse()
        .filter((result) => result.status === 'completed')
        .map((result) => ({
          time: formatSpeedtestDate(result.finishedAt),
          download: result.downloadMbps ?? 0,
          upload: result.uploadMbps ?? 0,
          ping: result.pingMs ?? 0,
        })),
    [speedtestHistory]
  );

  if (loading) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  const activeIface = snapshot?.interfaces.some((i) => i.iface === selectedIface)
    ? selectedIface
    : 'all';
  return (
    <div className="@container min-w-0 space-y-4">
      <header className="flex min-w-0 items-center gap-2">
        <select
          aria-label="Interface"
          className="mr-auto h-11 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-sm font-medium focus-visible:outline-primary @min-[32rem]:max-w-72"
          value={activeIface}
          onChange={(e) => setSelectedIface(e.target.value)}
        >
          <option value="all">All interfaces</option>
          {snapshot?.interfaces.map((i) => (
            <option key={i.iface} value={i.iface}>
              {i.iface} ({i.ip4 || i.ip6 || 'No IP'})
            </option>
          ))}
        </select>
        <select
          aria-label="Refresh"
          className="h-11 rounded-lg border border-border bg-card px-2 text-sm focus-visible:outline-primary"
          value={refreshMs}
          onChange={(e) => setRefreshMs(Number(e.target.value))}
        >
          {[2, 5, 10].map((seconds) => (
            <option key={seconds} value={seconds * 1000}>
              Every {seconds}s
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() =>
            loadSnapshot().catch((error: unknown) =>
              toast({
                title: 'Network snapshot failed',
                description: error instanceof Error ? error.message : 'Unknown error',
                variant: 'destructive',
              })
            )
          }
          className="flex size-11 items-center justify-center gap-2 rounded-lg border border-border bg-card text-sm font-medium hover:bg-muted @min-[32rem]:w-auto @min-[32rem]:px-4"
        >
          <RefreshCcw className="size-4" />
          <span className="@max-[32rem]:sr-only">Refresh now</span>
        </button>
      </header>
      {snapshot ? (
        <TrafficOverview snapshot={snapshot} selected={activeIface} />
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Network data unavailable. Refresh to retry.
        </p>
      )}
      {snapshot && <NetworkAlerts alerts={snapshot.alerts} />}
      <SpeedtestCard
        overview={speedtestOverview}
        historyCount={speedtestHistory.length}
        loading={speedtestLoading}
        running={speedtestRunning}
        scheduleSaving={scheduleSaving}
        onRun={runSpeedtest}
        onScheduleChange={updateSpeedtestSchedule}
        onOpenHistory={() => setShowSpeedtestHistory(true)}
      />

      {snapshot && <Connections connections={snapshot.connections} />}
      <button
        type="button"
        aria-expanded={diagnosticsOpen}
        aria-controls="network-terminal"
        className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted"
        onClick={() => {
          setDiagnosticsStarted(true);
          setDiagnosticsOpen(!diagnosticsOpen);
        }}
      >
        <Terminal className="size-4" />
        Network diagnostics
        <ChevronDown className={`ml-auto size-4 ${diagnosticsOpen ? 'rotate-180' : ''}`} />
      </button>
      <div id="network-terminal" hidden={!diagnosticsOpen}>
        {diagnosticsStarted && (
          <NetworkDiagnosticsTerminal
            sessionId={sessionId}
            command={terminalCommand}
            onCommandChange={setTerminalCommand}
          />
        )}
      </div>
      {showSpeedtestHistory && (
        <SpeedtestHistoryModal
          history={speedtestHistory}
          chartData={speedtestChartData}
          onClose={() => setShowSpeedtestHistory(false)}
        />
      )}
    </div>
  );
}
