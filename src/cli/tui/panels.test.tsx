/** @vitest-environment node */
import { renderToString } from 'ink';
import { act, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ListPanel, OverviewPanel } from './panels';

const overview = {
  health: {
    status: 'ok' as const,
    database: 'connected',
    uptime: 90000,
    metrics: { cpu: 28.9, memory: 66.2 },
    timestamp: '2026-12-08T01:00:00Z',
  },
  worker: { supported: true, online: true, runtimes: ['bash', 'python'] },
};

function renderPanel(panel: ReactNode, columns: number) {
  let output = '';
  act(() => {
    output = renderToString(panel, { columns });
  });
  return output;
}

describe('TUI panels', () => {
  it('shows readable health, meters, and worker state across terminal widths', () => {
    const desktop = renderPanel(<OverviewPanel data={overview} wide />, 100);
    expect(desktop).toContain('INSTANCE HEALTH');
    expect(desktop).toContain('28.9%');
    expect(desktop).toContain('66.2%');
    expect(desktop).toContain('bash, python');

    const compact = renderPanel(<OverviewPanel data={overview} wide={false} />, 40);
    expect(compact).toContain('HEALTHY');
    expect(compact).toContain('66.2%');
    expect(compact).toContain('CONNECTED');
    expect(compact.split('\n').length).toBeLessThan(12);
  });

  it('keeps the selected record visible when the viewport is shorter than a page', () => {
    const rows = Array.from({ length: 8 }, (_, index) => ({
      id: 'record-' + index,
      title: 'Node ' + index,
      state: 'online',
      detail: '—',
    }));
    const output = renderPanel(
      <ListPanel
        data={{ rows, nextCursor: null }}
        view="fleet"
        section="scripts"
        selected={7}
        width={50}
        visible={3}
      />,
      50
    );
    expect(output).toContain('▸ Node 7');
    expect(output).not.toContain('Node 0');
  });

  it('switches list columns between the Script Runner sections', () => {
    const rows = [
      {
        id: 'c16587f2-d387-4a94-a773-2d44ebe53828',
        title: 'Health check',
        state: 'succeeded',
        detail: '—',
      },
    ];
    const runs = renderPanel(
      <ListPanel
        data={{ rows, nextCursor: null }}
        view="scripts"
        section="runs"
        selected={0}
        width={90}
        visible={3}
      />,
      90
    );
    expect(runs).toContain('RUN');
    expect(runs).toContain('CREATED');
    const scripts = renderPanel(
      <ListPanel
        data={{ rows, nextCursor: null }}
        view="scripts"
        section="scripts"
        selected={0}
        width={90}
        visible={3}
      />,
      90
    );
    expect(scripts).toContain('SCRIPT');
    expect(scripts).toContain('FOLDER');
  });
});
