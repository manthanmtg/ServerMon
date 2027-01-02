import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AgentUpdateLogsPanel, type AgentUpdateLogEvent } from './AgentUpdateLogsPanel';

const baseLogs: AgentUpdateLogEvent[] = [
  {
    _id: 'log-1',
    createdAt: '2026-04-29T16:35:01.000Z',
    service: 'agent',
    level: 'info',
    eventType: 'agent.update.started',
    message: 'Agent update started',
  },
  {
    _id: 'log-2',
    service: 'agent',
    level: 'warn',
    eventType: 'agent.update.log',
    message: 'No timestamp event',
  },
];

describe('AgentUpdateLogsPanel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('formats log entries and handles missing timestamps', () => {
    render(<AgentUpdateLogsPanel logs={baseLogs} error={null} polling={true} />);

    expect(screen.getByText('Agent update logs')).toBeDefined();
    expect(screen.getByText('running')).toBeDefined();
    expect(screen.getByText(/\[INFO\] agent\.update\.started/)).toBeDefined();
    expect(screen.getByText(/\[--:--:--\] \[WARN\] agent\.update\.log/)).toBeDefined();
  });

  it('skips re-formatting log output when polling changes with identical logs', () => {
    const mapSpy = vi.spyOn(baseLogs, 'map');
    const { rerender } = render(
      <AgentUpdateLogsPanel logs={baseLogs} error={null} polling={true} />
    );

    expect(mapSpy).toHaveBeenCalledTimes(1);

    rerender(<AgentUpdateLogsPanel logs={baseLogs} error={null} polling={false} />);

    expect(screen.getByText('complete')).toBeDefined();
    expect(mapSpy).toHaveBeenCalledTimes(1);
  });

  it('skips re-formatting log output when error changes with identical logs', () => {
    const mapSpy = vi.spyOn(baseLogs, 'map');
    const { rerender } = render(
      <AgentUpdateLogsPanel logs={baseLogs} error={null} polling={true} />
    );

    expect(mapSpy).toHaveBeenCalledTimes(1);

    rerender(<AgentUpdateLogsPanel logs={baseLogs} error="Temporary error" polling={true} />);

    expect(mapSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to Date.toLocaleTimeString for invalid timestamps', () => {
    const invalidLogs: AgentUpdateLogEvent[] = [
      {
        _id: 'log-invalid',
        createdAt: 'not-a-date',
        level: 'error',
        eventType: 'agent.update.failed',
        message: 'Failed with invalid timestamp',
      },
    ];

    render(<AgentUpdateLogsPanel logs={invalidLogs} error={null} polling={false} />);

    expect(screen.getByText(/\[Invalid Date\] \[ERROR\] agent\.update\.failed/)).toBeDefined();
  });
});
