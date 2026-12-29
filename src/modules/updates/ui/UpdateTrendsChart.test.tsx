import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { UpdateTrendsChart, type UpdateTrendPoint } from './UpdateTrendsChart';

let areaChartRenderCount = 0;

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AreaChart: ({ children }: { children: ReactNode }) => {
    areaChartRenderCount += 1;
    return <svg data-testid="area-chart">{children}</svg>;
  },
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

const sampleHistory: UpdateTrendPoint[] = [
  { timestamp: 'Dec 28', count: 0 },
  { timestamp: 'Dec 29', count: 4 },
];

describe('UpdateTrendsChart', () => {
  beforeEach(() => {
    areaChartRenderCount = 0;
  });

  it('returns null when fewer than two points or all counts are zero', () => {
    const { container, rerender } = render(<UpdateTrendsChart historyData={[]} />);
    expect(container.firstChild).toBeNull();

    rerender(<UpdateTrendsChart historyData={[{ timestamp: 'Dec 29', count: 3 }]} />);
    expect(container.firstChild).toBeNull();

    rerender(
      <UpdateTrendsChart
        historyData={[
          { timestamp: 'Dec 28', count: 0 },
          { timestamp: 'Dec 29', count: 0 },
        ]}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders the chart when at least two points include a positive count', () => {
    render(<UpdateTrendsChart historyData={sampleHistory} />);
    expect(screen.getByText('Update trends')).toBeVisible();
    expect(screen.getByTestId('area-chart')).toBeInTheDocument();
  });

  it('skips re-rendering the chart when historyData reference is unchanged', () => {
    const { rerender } = render(<UpdateTrendsChart historyData={sampleHistory} />);
    expect(areaChartRenderCount).toBe(1);

    rerender(<UpdateTrendsChart historyData={sampleHistory} />);
    expect(areaChartRenderCount).toBe(1);

    const updatedHistory: UpdateTrendPoint[] = [
      ...sampleHistory,
      { timestamp: 'Dec 30', count: 2 },
    ];
    rerender(<UpdateTrendsChart historyData={updatedHistory} />);
    expect(areaChartRenderCount).toBe(2);
  });
});
