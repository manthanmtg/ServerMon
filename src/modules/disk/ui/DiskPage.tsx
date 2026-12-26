'use client';

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useMetrics, type SystemMetric } from '@/lib/MetricsContext';
import { HardDrive, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { motion } from 'framer-motion';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';
import { createLogger } from '@/lib/logger';
import DiskSettingsModal, { DiskSettings } from './DiskSettingsModal';
import { DiskHardwareHealth } from './DiskHardwareHealth';
import { DiskSummaryCards } from './components/DiskSummaryCards';
import { IoThroughputChart } from './components/IoThroughputChart';
import { FilesystemsTable } from './components/FilesystemsTable';
import { CapacityAnalysis } from './components/CapacityAnalysis';

const logger = createLogger('disk:page');

const SAMPLE_TIME_FORMATTER = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const SECTION_MOTION = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
};

function formatSampleTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? date.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : SAMPLE_TIME_FORMATTER.format(date);
}

export function buildIoHistory(history: Pick<SystemMetric, 'timestamp' | 'io'>[]) {
  return history.map((h) => ({
    timestamp: formatSampleTime(h.timestamp),
    read: h.io?.r_sec || 0,
    write: h.io?.w_sec || 0,
  }));
}

export interface DiskHealthDrive {
  smartStatus?: string;
  temperature?: number | null;
  name?: string;
  model?: string;
  interface?: string;
  type?: string;
  serialNum?: string;
  size: number;
}

interface DiskHealthData {
  layout: DiskHealthDrive[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isDiskSettings(value: unknown): value is DiskSettings {
  return isRecord(value) && (value.unitSystem === 'binary' || value.unitSystem === 'decimal');
}

function isDiskHealthDrive(value: unknown): value is DiskHealthDrive {
  return (
    isRecord(value) &&
    typeof value.size === 'number' &&
    Number.isFinite(value.size) &&
    (value.smartStatus === undefined || typeof value.smartStatus === 'string')
  );
}

function isDiskHealthData(value: unknown): value is DiskHealthData {
  return isRecord(value) && Array.isArray(value.layout) && value.layout.every(isDiskHealthDrive);
}

export default function DiskPage() {
  const { latest, history } = useMetrics();
  const [healthData, setHealthData] = useState<DiskHealthData | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [settings, setSettings] = useState<DiskSettings>({ unitSystem: 'binary' });
  const [showSettings, setShowSettings] = useState(false);
  const healthAbortRef = useRef<AbortController | null>(null);

  // Fetch settings
  useEffect(() => {
    const controller = new AbortController();
    const loadSettings = async () => {
      try {
        const res = await resilientFetch('/api/modules/disk/settings', {
          timeout: 5000,
          retries: 1,
          retryDelay: 250,
          retryOnStatuses: [500, 502, 503, 504],
          signal: controller.signal,
        });
        if (!res.ok) {
          logger.warn(`Failed to load disk settings: HTTP ${res.status}`);
          return;
        }
        const data = await safeJson<unknown>(res);
        const nextSettings = isRecord(data) ? data.settings : undefined;
        if (isDiskSettings(nextSettings)) {
          setSettings(nextSettings);
        }
      } catch (err) {
        if (!isAbortError(err)) {
          logger.error('Failed to load disk settings', err);
        }
      }
    };
    void loadSettings();
    return () => controller.abort();
  }, []);

  const fetchHealth = useCallback(async () => {
    healthAbortRef.current?.abort();
    const controller = new AbortController();
    healthAbortRef.current = controller;

    setLoadingHealth(true);
    setHealthError(null);
    try {
      const res = await resilientFetch('/api/modules/disk/health', {
        timeout: 8000,
        retries: 1,
        retryDelay: 250,
        retryOnStatuses: [500, 502, 503, 504],
        signal: controller.signal,
      });
      const data = await safeJson<unknown>(res);
      if (!res.ok) {
        const apiError =
          isRecord(data) && typeof data.error === 'string'
            ? data.error
            : `Failed to fetch disk health (${res.status})`;
        throw new Error(apiError);
      }
      if (!isDiskHealthData(data)) {
        throw new Error('Unexpected disk health response format');
      }
      if (healthAbortRef.current === controller) {
        setHealthData(data);
      }
    } catch (err) {
      if (isAbortError(err) || healthAbortRef.current !== controller) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to fetch disk health';
      logger.error('Failed to fetch health data', err);
      setHealthError(message);
    } finally {
      if (healthAbortRef.current === controller) {
        setLoadingHealth(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchHealth();
    return () => {
      healthAbortRef.current?.abort();
    };
  }, [fetchHealth]);

  const ioData = useMemo(() => buildIoHistory(history), [history]);

  // Derived stats for top cards
  const disks = latest?.disks || [];
  const primaryDisk =
    disks.find((d) => d.mount === '/System/Volumes/Data') ||
    disks.find((d) => d.mount === '/') ||
    disks[0];
  const totalIORead = latest?.io?.r_sec || 0;
  const totalIOWrite = latest?.io?.w_sec || 0;

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden animate-in fade-in duration-500">
      {/* Header / Toolbar */}
      <div className="flex items-center justify-between border-b border-border/50 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 px-2 py-1 lg:px-6 lg:py-3">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-primary" />
            <h2 className="text-sm font-bold uppercase tracking-widest text-foreground">
              Storage Dashboard
            </h2>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <motion.div
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.99 }}
            transition={{ type: 'spring', stiffness: 280, damping: 22 }}
            className="inline-flex"
          >
            <Button
              variant="outline"
              size="sm"
              aria-label="Disk settings"
              onClick={() => setShowSettings(true)}
              className="min-h-[44px] min-w-[44px] px-0! text-muted-foreground transition-all hover:scale-105 hover:text-primary focus-visible:ring-2 focus-visible:ring-primary lg:h-8 lg:min-h-8 lg:w-8 lg:min-w-8"
            >
              <Settings2 className="h-4 w-4" />
            </Button>
          </motion.div>
        </div>
      </div>

      <div className="flex-1 lg:overflow-y-auto py-3 space-y-3 lg:p-6 lg:space-y-6 custom-scrollbar">
        <motion.div
          initial={SECTION_MOTION.initial}
          animate={SECTION_MOTION.animate}
          transition={{ duration: 0.32 }}
        >
          <DiskSummaryCards
            disks={disks}
            drives={healthData?.layout ?? []}
            loadingHealth={loadingHealth}
            healthError={healthError}
            primaryDisk={primaryDisk}
            settings={settings}
            totalIORead={totalIORead}
            totalIOWrite={totalIOWrite}
          />
        </motion.div>

        <motion.div
          className="grid grid-cols-1 lg:grid-cols-3 gap-3 lg:gap-6"
          initial={SECTION_MOTION.initial}
          animate={SECTION_MOTION.animate}
          transition={{ duration: 0.32, delay: 0.05 }}
        >
          {/* I/O Throughput Chart */}
          <IoThroughputChart ioData={ioData} settings={settings} />

          {/* Disk Space Table */}
          <FilesystemsTable disks={latest?.disks || []} settings={settings} />
        </motion.div>

        <motion.div
          className="grid grid-cols-1 lg:grid-cols-2 gap-6 pb-6"
          initial={SECTION_MOTION.initial}
          animate={SECTION_MOTION.animate}
          transition={{ duration: 0.32, delay: 0.1 }}
        >
          {/* Capacity Analysis */}
          <CapacityAnalysis settings={settings} />

          {/* Physical Hardware Health */}
          <DiskHardwareHealth
            loadingHealth={loadingHealth}
            healthData={healthData}
            healthError={healthError}
            onRetry={fetchHealth}
            settings={settings}
          />
        </motion.div>
      </div>

      {showSettings && (
        <DiskSettingsModal
          settings={settings}
          onClose={() => setShowSettings(false)}
          onSaved={(next) => {
            setSettings(next);
            setShowSettings(false);
          }}
        />
      )}
    </div>
  );
}
