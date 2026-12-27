import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ServicesChartsPanel } from './ServicesChartsPanel';
import type { ServicesSnapshot } from '../../types';

vi.mock('recharts', async () => {
  const original = await vi.importActual('recharts');
  return {
    ...original,
    LineChart: ({ data }: { data: unknown }) => (
      <div data-testid="history">{JSON.stringify(data)}</div>
    ),
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  };
});

function makeSnapshot(history: ServicesSnapshot['history']): ServicesSnapshot {
  return {
    services: [
      {
        name: 'nginx.service',
        description: 'Nginx HTTP Server',
        loadState: 'loaded',
        activeState: 'active',
        subState: 'running',
        type: 'simple',
        mainPid: 100,
        cpuPercent: 12.5,
        memoryBytes: 1024 * 1024 * 64,
        memoryPercent: 2.0,
        uptimeSeconds: 3600,
        restartCount: 0,
        enabled: true,
        unitFileState: 'enabled',
        fragmentPath: '/lib/systemd/system/nginx.service',
      },
    ],
    systemdAvailable: true,
    source: 'systemd',
    summary: {
      total: 1,
      running: 1,
      exited: 0,
      failed: 0,
      inactive: 0,
      enabled: 1,
      disabled: 0,
      healthScore: 100,
    },
    timers: [],
    alerts: [],
    history,
    timestamp: '2026-12-27T12:00:00.000Z',
  };
}

describe('ServicesChartsPanel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reuses a cached time formatter for valid timestamps and preserves series alignment', () => {
    const toLocaleSpy = vi.spyOn(Date.prototype, 'toLocaleTimeString');
    const firstTs = '2026-12-27T10:15:30.000Z';
    const secondTs = '2026-12-27T10:16:30.000Z';
    const expectedFormatter = new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });

    const snapshot = makeSnapshot([
      {
        timestamp: firstTs,
        services: [
          { name: 'db.service', cpuPercent: 40, memoryBytes: 1024 * 1024 * 32 },
          { name: 'nginx.service', cpuPercent: 10, memoryBytes: 1024 * 1024 * 64 },
        ],
      },
      {
        timestamp: secondTs,
        services: [
          { name: 'nginx.service', cpuPercent: 25, memoryBytes: 1024 * 1024 * 64 },
          { name: 'db.service', cpuPercent: 5, memoryBytes: 1024 * 1024 * 32 },
        ],
      },
    ]);

    render(<ServicesChartsPanel snapshot={snapshot} />);

    expect(toLocaleSpy).not.toHaveBeenCalled();

    const parsed = JSON.parse(screen.getByTestId('history').textContent ?? '[]') as Array<
      Record<string, unknown>
    >;
    expect(parsed).toEqual([
      {
        time: expectedFormatter.format(new Date(firstTs)),
        cpu0: 10,
        cpu1: 40,
      },
      {
        time: expectedFormatter.format(new Date(secondTs)),
        cpu0: 25,
        cpu1: 5,
      },
    ]);
  });

  it('falls back to toLocaleTimeString for invalid timestamps without throwing', () => {
    const invalidTs = 'not-a-timestamp';
    const validTs = '2026-12-27T10:16:30.000Z';
    const expectedValid = new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).format(new Date(validTs));

    const snapshot = makeSnapshot([
      {
        timestamp: invalidTs,
        services: [{ name: 'nginx.service', cpuPercent: 3, memoryBytes: 1024 }],
      },
      {
        timestamp: validTs,
        services: [{ name: 'nginx.service', cpuPercent: 4, memoryBytes: 1024 }],
      },
    ]);

    render(<ServicesChartsPanel snapshot={snapshot} />);

    const parsed = JSON.parse(screen.getByTestId('history').textContent ?? '[]') as Array<
      Record<string, unknown>
    >;
    expect(parsed[0].time).toBe(new Date(invalidTs).toLocaleTimeString());
    expect(parsed[1].time).toBe(expectedValid);
  });
});
