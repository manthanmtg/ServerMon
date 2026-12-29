// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Event } from '@/lib/llm/contract';

const areaChartSpy = vi.fn();

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="responsive-container">{children}</div>
  ),
  AreaChart: ({
    data,
    margin,
    children,
  }: {
    data: { time: string; value: number | null | undefined }[];
    margin: object;
    children: React.ReactNode;
  }) => {
    areaChartSpy({ data, margin });
    return (
      <div data-testid="area-chart" data-count={data.length}>
        {children}
      </div>
    );
  },
  Area: ({ name }: { name: string }) => <div data-testid="area-series" data-name={name} />,
  Tooltip: ({ contentStyle }: { contentStyle: object }) => {
    areaChartSpy({ contentStyle });
    return null;
  },
  XAxis: () => null,
  YAxis: ({ tick }: { tick: object }) => {
    areaChartSpy({ tick });
    return null;
  },
}));

import { Trend } from './Trend';
import { time } from './shared';

const makeEvent = (overrides: Partial<Event>): Event => ({
  _id: 'evt-1',
  at: Date.parse('2026-12-29T12:00:00.000Z'),
  action: 'gateway',
  actor: 'tester',
  status: 200,
  ...overrides,
});

describe('Trend', () => {
  it('memoizes chart rendering when parent re-renders with identical props', () => {
    areaChartSpy.mockClear();
    const events = [
      makeEvent({ _id: 'e2', at: Date.parse('2026-12-29T12:02:00.000Z'), duration: 240 }),
      makeEvent({ _id: 'e1', at: Date.parse('2026-12-29T12:01:00.000Z'), duration: 120 }),
    ];

    const { rerender } = render(<Trend events={events} />);
    expect(screen.getByText('Last 2 observations · chronological')).toBeInTheDocument();
    expect(screen.getByTestId('area-series')).toHaveAttribute('data-name', 'duration');

    const initialCalls = areaChartSpy.mock.calls.length;
    expect(initialCalls).toBeGreaterThan(0);

    // Re-rendering with the same events reference and omitted samples should skip AreaChart render
    rerender(<Trend events={events} />);
    expect(areaChartSpy.mock.calls.length).toBe(initialCalls);

    // First call contains chronological data (oldest first)
    const firstChartCall = areaChartSpy.mock.calls[0][0] as {
      data: { time: string; value: number }[];
      margin: object;
    };
    expect(firstChartCall.data.map((point) => point.value)).toEqual([120, 240]);
  });

  it('switches to host sample metrics and computes RAM usage percentage', () => {
    areaChartSpy.mockClear();
    const events = [makeEvent({ _id: 'e1', duration: 100 })];
    const samples = [
      makeEvent({
        _id: 's1',
        action: 'sample',
        hardware: {
          ram: 1000,
          available: 250,
          disk: null,
          cpu: 42,
          gpu: 65,
          vram: null,
          used: null,
          temp: 71,
          power: null,
          device: null,
          service: 'active',
          managed: false,
          installable: false,
          config: '',
          release: '',
        },
      }),
    ];

    render(<Trend events={events} samples={samples} />);
    fireEvent.change(screen.getByLabelText('Chart metric'), { target: { value: 'ram' } });

    expect(screen.getByTestId('area-series')).toHaveAttribute('data-name', 'ram');
    const latestChartCall = [...areaChartSpy.mock.calls]
      .reverse()
      .find(([arg]) => Array.isArray((arg as { data?: unknown }).data))?.[0] as {
      data: { value: number }[];
    };
    expect(latestChartCall.data).toHaveLength(1);
    expect(latestChartCall.data[0].value).toBe(75);
  });

  it('renders empty state when no metric values are present', () => {
    render(<Trend events={[makeEvent({ _id: 'e1' })]} />);
    expect(screen.getByText('No measurements in this range')).toBeInTheDocument();
  });

  it('keeps static Recharts style object identities stable across metric changes', () => {
    areaChartSpy.mockClear();
    const events = [makeEvent({ _id: 'e1', duration: 120, ttft: 30 })];

    render(<Trend events={events} />);
    const initialChartArg = areaChartSpy.mock.calls[0][0] as { margin: object };
    const initialTickArg = areaChartSpy.mock.calls[1][0] as { tick: object };
    const initialTooltipArg = areaChartSpy.mock.calls[2][0] as { contentStyle: object };

    areaChartSpy.mockClear();
    fireEvent.change(screen.getByLabelText('Chart metric'), { target: { value: 'ttft' } });

    const nextChartArg = areaChartSpy.mock.calls[0][0] as { margin: object };
    const nextTickArg = areaChartSpy.mock.calls[1][0] as { tick: object };
    const nextTooltipArg = areaChartSpy.mock.calls[2][0] as { contentStyle: object };

    expect(nextChartArg.margin).toBe(initialChartArg.margin);
    expect(nextTickArg.tick).toBe(initialTickArg.tick);
    expect(nextTooltipArg.contentStyle).toBe(initialTooltipArg.contentStyle);
  });
});

describe('llm shared time()', () => {
  it('returns Never for empty values and formats timestamps consistently', () => {
    expect(time()).toBe('Never');
    expect(time(0)).toBe('Never');
    const ts = Date.parse('2026-12-29T12:00:00.000Z');
    const expected = new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(ts));
    expect(time(ts)).toBe(expected);
  });
});
