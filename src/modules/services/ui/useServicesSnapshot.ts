import { useCallback, useEffect, useRef, useState } from 'react';
import type { ServicesSnapshot } from '../types';

const SERVICES_SNAPSHOT_TIMEOUT_MS = 8_000;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isServicesSnapshot(value: unknown): value is ServicesSnapshot {
  if (!isObject(value)) {
    return false;
  }

  const candidate = value;
  if (!['systemd', 'mock'].includes(candidate.source as string)) {
    return false;
  }

  const summary = candidate.summary;
  if (!isObject(summary)) {
    return false;
  }

  const services = candidate.services;
  const timers = candidate.timers;
  const alerts = candidate.alerts;
  const history = candidate.history;

  const hasValidServices =
    Array.isArray(services) &&
    services.every(
      (service) =>
        isObject(service) &&
        typeof service.name === 'string' &&
        typeof service.description === 'string' &&
        typeof service.activeState === 'string' &&
        typeof service.subState === 'string' &&
        typeof service.cpuPercent === 'number' &&
        typeof service.memoryBytes === 'number' &&
        typeof service.type === 'string' &&
        typeof service.mainPid === 'number' &&
        typeof service.uptimeSeconds === 'number' &&
        typeof service.restartCount === 'number' &&
        typeof service.enabled === 'boolean' &&
        typeof service.unitFileState === 'string' &&
        typeof service.fragmentPath === 'string' &&
        (service.triggeredBy === undefined || typeof service.triggeredBy === 'string') &&
        [service.requires, service.wants, service.after].every(
          (list) =>
            list === undefined ||
            (Array.isArray(list) && list.every((item) => typeof item === 'string'))
        )
    );
  const hasValidTimers =
    Array.isArray(timers) &&
    timers.every(
      (timer) =>
        isObject(timer) &&
        typeof timer.name === 'string' &&
        typeof timer.activates === 'string' &&
        typeof timer.nextRun === 'string' &&
        typeof timer.lastRun === 'string'
    );
  const hasValidAlerts =
    Array.isArray(alerts) &&
    alerts.every(
      (alert) =>
        isObject(alert) &&
        ['severity', 'service', 'title', 'message', 'firstSeenAt', 'lastSeenAt'].every(
          (key) => typeof alert[key] === 'string'
        )
    );
  const hasValidHistory =
    Array.isArray(history) &&
    history.every(
      (item) =>
        isObject(item) &&
        typeof item.timestamp === 'string' &&
        Array.isArray(item.services) &&
        item.services.every(
          (point) =>
            isObject(point) &&
            typeof point.name === 'string' &&
            typeof point.cpuPercent === 'number'
        )
    );

  return (
    typeof candidate.systemdAvailable === 'boolean' &&
    typeof summary.total === 'number' &&
    typeof summary.running === 'number' &&
    typeof summary.exited === 'number' &&
    typeof summary.failed === 'number' &&
    typeof summary.inactive === 'number' &&
    typeof summary.enabled === 'number' &&
    typeof summary.disabled === 'number' &&
    typeof summary.healthScore === 'number' &&
    hasValidServices &&
    hasValidTimers &&
    hasValidAlerts &&
    hasValidHistory &&
    typeof candidate.timestamp === 'string' &&
    Number.isFinite(Date.parse(candidate.timestamp))
  );
}

export function useServicesSnapshot(refreshMs: number) {
  const [snapshot, setSnapshot] = useState<ServicesSnapshot | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const current = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setRefreshing(true);
    const timeout = window.setTimeout(() => controller.abort(), SERVICES_SNAPSHOT_TIMEOUT_MS);
    try {
      const response = await fetch('/api/modules/services', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Services unavailable');
      const data: unknown = await response.json();
      if (!isServicesSnapshot(data)) throw new Error('Invalid services snapshot');
      if (current.current === controller) {
        setSnapshot(data);
        setError(false);
      }
    } catch {
      if (current.current === controller) setError(true);
    } finally {
      clearTimeout(timeout);
      if (current.current === controller) {
        current.current = null;
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      current.current?.abort();
      current.current = null;
    };
  }, [refresh]);

  useEffect(() => {
    // A slow host must be able to finish a reading even at the shortest interval.
    const interval = window.setInterval(() => {
      if (!current.current && !document.hidden) void refresh();
    }, refreshMs);
    return () => window.clearInterval(interval);
  }, [refresh, refreshMs]);

  return { snapshot, error, refreshing, refresh };
}
