'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { FLEET_LOG_LEVELS, FLEET_LOG_SERVICES } from '@/lib/fleet/enums';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';

const LOGS_FETCH_TIMEOUT_MS = 10_000;
const TRANSIENT_RETRY_STATUSES = [502, 503, 504];

interface LogEvent {
  _id: string;
  createdAt: string;
  service: string;
  level: string;
  eventType: string;
  message: string;
  nodeId?: string;
  correlationId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLogEvent(value: unknown): value is LogEvent {
  return (
    isRecord(value) &&
    typeof value._id === 'string' &&
    typeof value.createdAt === 'string' &&
    typeof value.service === 'string' &&
    typeof value.level === 'string' &&
    typeof value.eventType === 'string' &&
    typeof value.message === 'string'
  );
}

function getErrorMessage(body: unknown, status: number): string {
  if (isRecord(body) && typeof body.error === 'string' && body.error.trim().length > 0) {
    return body.error;
  }
  return `HTTP ${status}`;
}

interface PreparedLogEvent extends LogEvent {
  displayTime: string;
}

const logTimeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

function formatLogTime(createdAt: string): string {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? date.toLocaleTimeString() : logTimeFormatter.format(date);
}

function prepareLogEvents(rawEvents: LogEvent[]): PreparedLogEvent[] {
  return rawEvents.map((ev) => ({
    ...ev,
    displayTime: formatLogTime(ev.createdAt),
  }));
}

function logEventsEqual(left: PreparedLogEvent[], right: LogEvent[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((event, index) => {
    const other = right[index];
    return (
      event._id === other._id &&
      event.createdAt === other.createdAt &&
      event.service === other.service &&
      event.level === other.level &&
      event.eventType === other.eventType &&
      event.message === other.message &&
      event.nodeId === other.nodeId &&
      event.correlationId === other.correlationId
    );
  });
}

export function NodeLogsView({ nodeId }: { nodeId: string }) {
  const [events, setEvents] = useState<PreparedLogEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState<string>('');
  const [service, setService] = useState<string>('');
  const [eventType, setEventType] = useState<string>('');
  const [reloadToken, setReloadToken] = useState(0);
  const requestIdRef = useRef(0);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    params.set('nodeId', nodeId);
    params.set('limit', '100');
    if (level) params.set('level', level);
    if (service) params.set('service', service);
    if (eventType) params.set('eventType', eventType);
    return params.toString();
  }, [nodeId, level, service, eventType]);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    const controller = new AbortController();
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      const requestId = ++requestIdRef.current;
      try {
        const res = await resilientFetch(`/api/fleet/logs?${query}`, {
          cache: 'no-store',
          timeout: LOGS_FETCH_TIMEOUT_MS,
          retries: 1,
          retryDelay: 500,
          retryOnStatuses: TRANSIENT_RETRY_STATUSES,
          signal: controller.signal,
        });
        const data = await safeJson<unknown>(res);
        if (cancelled || requestId !== requestIdRef.current) return;
        if (!res.ok) {
          throw new Error(getErrorMessage(data, res.status));
        }
        if (!isRecord(data) || !Array.isArray(data.events) || !data.events.every(isLogEvent)) {
          throw new Error('Malformed logs response');
        }
        const nextEvents = data.events;
        setEvents((current) =>
          current !== null && logEventsEqual(current, nextEvents)
            ? current
            : prepareLogEvents(nextEvents)
        );
        setError(null);
      } catch (e) {
        if (cancelled || requestId !== requestIdRef.current || isAbortError(e)) return;
        setError(e instanceof Error ? e.message : 'Failed to load logs');
      } finally {
        inFlight = false;
      }
    };
    void load();
    const iv = setInterval(() => {
      void load();
    }, 5000);
    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(iv);
    };
  }, [query, reloadToken]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between flex-wrap gap-2">
        <CardTitle>Logs</CardTitle>
        <div className="flex flex-wrap gap-2 items-center">
          <select
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            aria-label="Filter level"
            className="h-9 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="">All levels</option>
            {FLEET_LOG_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <select
            value={service}
            onChange={(e) => setService(e.target.value)}
            aria-label="Filter service"
            className="h-9 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="">All services</option>
            {FLEET_LOG_SERVICES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <div className="w-48">
            <Input
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              placeholder="Event type"
              aria-label="Filter event type"
            />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive mb-2"
          >
            <span>{error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReloadToken((token) => token + 1)}
            >
              Retry
            </Button>
          </div>
        )}
        {!events && !error && (
          <div className="flex justify-center py-12">
            <Spinner />
          </div>
        )}
        {events && events.length === 0 && (
          <p className="text-sm text-muted-foreground">No log events.</p>
        )}
        {events && events.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="py-2 pr-2 font-medium">Time</th>
                  <th className="py-2 pr-2 font-medium">Service</th>
                  <th className="py-2 pr-2 font-medium">Level</th>
                  <th className="py-2 pr-2 font-medium">Event</th>
                  <th className="py-2 pr-2 font-medium">Message</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => (
                  <tr key={ev._id} className="border-b border-border/40 last:border-none">
                    <td className="py-1 pr-2 text-muted-foreground whitespace-nowrap font-mono">
                      {ev.displayTime}
                    </td>
                    <td className="py-1 pr-2">{ev.service}</td>
                    <td className="py-1 pr-2">
                      <Badge variant={levelVariant(ev.level)}>{ev.level}</Badge>
                    </td>
                    <td className="py-1 pr-2 font-mono">{ev.eventType}</td>
                    <td className="py-1 pr-2 break-words max-w-[40ch]">{ev.message}</td>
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

function levelVariant(
  level: string
): 'default' | 'destructive' | 'warning' | 'success' | 'outline' {
  if (level === 'error') return 'destructive';
  if (level === 'warn') return 'warning';
  if (level === 'audit') return 'success';
  return 'outline';
}
