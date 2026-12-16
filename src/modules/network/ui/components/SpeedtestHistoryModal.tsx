import { Dialog } from '@/components/ui/Dialog';
import { Badge } from '@/components/ui/badge';
import { formatMbps, formatLatency, formatSpeedtestDate } from './SpeedtestCard';
import {
  LineChart,
  Line,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import type { NetworkSpeedtestResult } from '../../types';

export function SpeedtestHistoryModal({
  history,
  chartData,
  onClose,
}: {
  history: NetworkSpeedtestResult[];
  chartData: Array<{ time: string; download: number; upload: number; ping: number }>;
  onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Speedtest History"
      description="Download, upload, and latency from manual and scheduled runs."
      mobileBack
      size="xl"
      className="max-lg:p-0"
      contentClassName="max-lg:h-dvh max-lg:max-h-dvh max-lg:rounded-none max-lg:border-0 lg:max-w-5xl"
      headerClassName="max-lg:pt-[max(1rem,env(safe-area-inset-top))]"
      bodyClassName="space-y-5 max-lg:pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div className="h-56 lg:h-[320px] rounded-xl border border-border/50 bg-muted/20 p-3 shadow-inner">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData}>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="time" tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} />
            <YAxis
              yAxisId="speed"
              tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
              tickFormatter={(value) => `${value} Mbps`}
            />
            <YAxis
              yAxisId="latency"
              orientation="right"
              tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
              tickFormatter={(value) => `${value} ms`}
            />
            <Tooltip
              contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)' }}
            />
            <Legend />
            <Line
              yAxisId="speed"
              type="monotone"
              dataKey="download"
              name="Download Mbps"
              stroke="var(--success)"
              strokeWidth={2}
              dot={false}
            />
            <Line
              yAxisId="speed"
              type="monotone"
              dataKey="upload"
              name="Upload Mbps"
              stroke="var(--primary)"
              strokeWidth={2}
              dot={false}
            />
            <Line
              yAxisId="latency"
              type="monotone"
              dataKey="ping"
              name="Latency (ms)"
              stroke="var(--warning)"
              strokeWidth={2}
              dot={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="lg:overflow-x-auto rounded-xl border border-border/50 bg-card/40 shadow-sm">
        <table className="max-lg:block w-full text-sm">
          <thead className="max-lg:sr-only border-b border-border/50 bg-muted/30 text-left text-xs uppercase tracking-[0.16em] text-muted-foreground">
            <tr>
              <th className="px-4 py-3">Time</th>
              <th className="px-4 py-3">Trigger</th>
              <th className="px-4 py-3">Down</th>
              <th className="px-4 py-3">Up</th>
              <th className="px-4 py-3">Latency</th>
              <th className="px-4 py-3">Server</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="max-lg:block divide-y divide-border/40">
            {history.map((result) => (
              <tr
                key={result.id ?? `${result.startedAt}-${result.trigger}`}
                className="transition-colors hover:bg-muted/20 max-lg:grid max-lg:grid-cols-2 max-lg:gap-2 max-lg:p-3 max-lg:text-xs max-lg:wrap-anywhere max-lg:[&>td]:p-0"
              >
                <td className="px-4 py-3 lg:whitespace-nowrap">
                  {formatSpeedtestDate(result.finishedAt)}
                </td>
                <td className="px-4 py-3 capitalize max-lg:text-right">{result.trigger}</td>
                <td className="px-4 py-3 tabular-nums">
                  <span aria-hidden="true" className="block text-muted-foreground lg:hidden">
                    Down
                  </span>
                  {formatMbps(result.downloadMbps)}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  <span aria-hidden="true" className="block text-muted-foreground lg:hidden">
                    Up
                  </span>
                  {formatMbps(result.uploadMbps)}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  <span aria-hidden="true" className="block text-muted-foreground lg:hidden">
                    Latency
                  </span>
                  {formatLatency(result.pingMs)}
                </td>
                <td className="lg:max-w-[260px] lg:truncate max-lg:col-span-full max-lg:row-start-4 max-lg:text-muted-foreground px-4 py-3">
                  {result.serverName || result.error || '-'}
                </td>
                <td className="px-4 py-3">
                  <Badge variant={result.status === 'completed' ? 'success' : 'destructive'}>
                    {result.status.toUpperCase()}
                  </Badge>
                </td>
              </tr>
            ))}
            {history.length === 0 && (
              <tr>
                <td className="px-4 py-8 text-center text-muted-foreground" colSpan={7}>
                  No speedtest history yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Dialog>
  );
}
