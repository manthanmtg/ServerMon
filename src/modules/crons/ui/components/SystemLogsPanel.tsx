'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import type { CronLogEntry } from '../../types';
import { LivePastTime } from './LiveTime';

interface SystemLogsPanelProps {
  recentLogs: CronLogEntry[];
}

export function SystemLogsPanel({ recentLogs }: SystemLogsPanelProps) {
  return (
    <Card
      id="cron-view-panel-logs"
      role="tabpanel"
      aria-labelledby="cron-view-tab-logs"
      className="border-border/60"
    >
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Recent System Cron Logs</CardTitle>
            <p className="text-sm text-muted-foreground">Parsed from system journal or syslog.</p>
          </div>
          <Badge variant="outline">{recentLogs.length} entries</Badge>
        </div>
      </CardHeader>
      <CardContent>
        {recentLogs.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">
            No recent cron logs found.
          </p>
        ) : (
          <div className="max-h-[500px] overflow-y-auto space-y-1 font-mono text-xs">
            {recentLogs.map((entry, i) => (
              <div
                key={i}
                className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 rounded px-2 py-2 hover:bg-muted/20 @xl:grid-cols-[auto_auto_1fr]"
              >
                <span className="text-muted-foreground shrink-0 w-[80px]">
                  <LivePastTime iso={entry.timestamp} />
                </span>
                <Badge variant="secondary" className="w-fit text-xs">
                  PID {entry.pid}
                </Badge>
                <span className="col-span-full text-foreground [overflow-wrap:anywhere] @xl:col-span-1">
                  {entry.message}
                </span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
