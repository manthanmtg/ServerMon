'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import ProShell from '@/components/layout/ProShell';
import { useMetrics } from '@/lib/MetricsContext';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Activity, Zap, Database, Brain, Terminal } from 'lucide-react';
import { formatBytes } from '@/lib/utils';
import { useToast } from '@/components/ui/toast';
import { motion } from 'framer-motion';
import { z } from 'zod';
import { MemoryStatusSummary, type MemoryStatCard } from './MemoryStatusSummary';
import { MemoryBreakdownPanel, type MemoryBreakdownRow } from './MemoryBreakdownPanel';
import { MemoryTopProcessesTable, type MemoryProcess } from './MemoryTopProcessesTable';

const memoryStatsSchema = z.object({
  total: z.number().finite().nonnegative(),
  active: z.number().finite().nonnegative(),
  buffers: z.number().finite().nonnegative(),
  cached: z.number().finite().nonnegative(),
  slab: z.number().finite().nonnegative(),
  swaptotal: z.number().finite().nonnegative(),
  swapused: z.number().finite().nonnegative(),
});

const memoryProcessSchema = z.object({
  pid: z.number().int().nonnegative(),
  name: z.string(),
  user: z.string().default(''),
  mem: z.number().finite().nonnegative(),
  memRss: z.number().finite().nonnegative(),
  memVsz: z.number().finite().nonnegative(),
});

const memoryProcessesSchema = z.array(memoryProcessSchema);

type MemoryStats = z.infer<typeof memoryStatsSchema>;

export function deriveMemoryStatCards({
  memTotal,
  memUsed,
  swapTotal,
  swapUsed,
}: {
  memTotal?: number;
  memUsed?: number;
  swapTotal?: number;
  swapUsed?: number;
}): MemoryStatCard[] {
  return [
    {
      label: 'Total RAM',
      value: memTotal !== undefined ? formatBytes(memTotal) : '--',
      icon: Database,
    },
    { label: 'Used RAM', value: memUsed !== undefined ? formatBytes(memUsed) : '--', icon: Zap },
    {
      label: 'Total Swap',
      value: swapTotal !== undefined ? formatBytes(swapTotal) : '--',
      icon: Terminal,
    },
    {
      label: 'Used Swap',
      value: swapUsed !== undefined ? formatBytes(swapUsed) : '--',
      icon: Brain,
    },
  ];
}

export function deriveMemoryBreakdownRows(detailedStats: MemoryStats | null): MemoryBreakdownRow[] {
  return [
    {
      label: 'Active',
      value: detailedStats?.active,
      total: detailedStats?.total,
      color: 'bg-primary',
    },
    {
      label: 'Cached',
      value: detailedStats?.cached,
      total: detailedStats?.total,
      color: 'bg-success',
    },
    {
      label: 'Buffers',
      value: detailedStats?.buffers,
      total: detailedStats?.total,
      color: 'bg-warning',
    },
    {
      label: 'Slab',
      value: detailedStats?.slab,
      total: detailedStats?.total,
      color: 'bg-muted-foreground',
    },
  ];
}

export default function MemoryPage() {
  const { latest, history } = useMetrics();
  const { toast } = useToast();
  const [detailedStats, setDetailedStats] = useState<MemoryStats | null>(null);
  const [topProcs, setTopProcs] = useState<MemoryProcess[]>([]);
  const [processStatus, setProcessStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [isRefreshing, setIsRefreshing] = useState(true);
  const [detailsLoadFailed, setDetailsLoadFailed] = useState(false);

  const fetchData = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const statsRequest = fetch('/api/modules/memory/stats', {
        signal: AbortSignal.timeout(8_000),
      }).then(async (response): Promise<MemoryStats> => {
        if (!response.ok) throw new Error('Failed to fetch memory stats');
        return memoryStatsSchema.parse(await response.json());
      });
      const processesRequest = fetch('/api/modules/memory/processes?limit=15', {
        signal: AbortSignal.timeout(8_000),
      }).then(async (response): Promise<MemoryProcess[]> => {
        if (!response.ok) throw new Error('Failed to fetch memory processes');
        return memoryProcessesSchema.parse(await response.json());
      });
      const [statsResult, processesResult] = await Promise.allSettled([
        statsRequest,
        processesRequest,
      ]);

      if (statsResult.status === 'fulfilled') {
        setDetailedStats(statsResult.value);
        setDetailsLoadFailed(false);
      } else {
        setDetailsLoadFailed(true);
      }

      if (processesResult.status === 'fulfilled') {
        setTopProcs(processesResult.value);
        setProcessStatus('ready');
      } else {
        setProcessStatus('error');
      }
    } catch {
      setDetailsLoadFailed(true);
      setProcessStatus('error');
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 10000);
    return () => clearInterval(interval);
  }, [fetchData]);

  const handleKillProcess = useCallback(
    async (pid: number) => {
      try {
        const res = await fetch(`/api/modules/processes`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pid, signal: 'SIGTERM' }),
        });

        if (res.ok) {
          toast({ title: 'Success', description: `Process ${pid} terminated`, variant: 'success' });
          fetchData();
        } else {
          throw new Error('Failed to kill process');
        }
      } catch (_err: unknown) {
        toast({
          title: 'Error',
          description: 'Failed to terminate process',
          variant: 'destructive',
        });
      }
    },
    [toast, fetchData]
  );

  const isHighPressure = latest ? latest.memory > 85 : false;
  const statCards = useMemo(
    () =>
      deriveMemoryStatCards({
        memTotal: latest?.memTotal,
        memUsed: latest?.memUsed,
        swapTotal: detailedStats?.swaptotal,
        swapUsed: detailedStats?.swapused,
      }),
    [detailedStats?.swaptotal, detailedStats?.swapused, latest?.memTotal, latest?.memUsed]
  );
  const breakdownRows = useMemo(() => deriveMemoryBreakdownRows(detailedStats), [detailedStats]);

  return (
    <ProShell title="Memory" subtitle="Resource Diagnostics">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="space-y-6"
      >
        <MemoryStatusSummary
          isHighPressure={isHighPressure}
          memoryPressure={latest?.memory}
          statCards={statCards}
        />

        {/* Charts Area */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-6 rounded-3xl bg-card border border-border shadow-md">
            <div className="flex items-center justify-between mb-8">
              <div>
                <h3 className="text-lg font-bold tracking-tight">RAM Historical</h3>
                <p className="text-xs text-muted-foreground font-medium">
                  Real-time telemetry stream
                </p>
              </div>
              <div className="p-2 rounded-xl bg-accent/50 text-accent-foreground">
                <Activity className="w-4 h-4" />
              </div>
            </div>
            <div className="h-[280px] -mx-4">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="memGradMain" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="var(--primary)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="var(--border)"
                    opacity={0.3}
                  />
                  <XAxis dataKey="timestamp" hide={true} />
                  <YAxis
                    domain={[0, 100]}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                    unit="%"
                    width={40}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--card)',
                      borderRadius: '12px',
                      border: '1px solid var(--border)',
                      fontSize: '12px',
                      boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
                    }}
                    itemStyle={{ color: 'var(--primary)', fontWeight: 'bold' }}
                    labelStyle={{ color: 'var(--muted-foreground)', marginBottom: '4px' }}
                  />
                  <Area
                    type="monotone"
                    dataKey="memory"
                    stroke="var(--primary)"
                    strokeWidth={3}
                    fill="url(#memGradMain)"
                    isAnimationActive={true}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <MemoryBreakdownPanel
            hasDetails={detailedStats !== null}
            breakdownRows={breakdownRows}
            swapTotal={detailedStats?.swaptotal ?? 0}
            swapUsed={detailedStats?.swapused ?? 0}
            isRefreshing={isRefreshing}
            detailsLoadFailed={detailsLoadFailed}
            onRefresh={fetchData}
          />
        </div>

        <MemoryTopProcessesTable
          topProcs={topProcs}
          status={processStatus}
          onKillProcess={handleKillProcess}
        />
      </motion.div>
    </ProShell>
  );
}
