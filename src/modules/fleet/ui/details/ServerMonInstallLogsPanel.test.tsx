import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ServerMonInstallLogsPanel, type InstallLogEvent } from './ServerMonInstallLogsPanel';

const baseLogs: InstallLogEvent[] = [
  {
    _id: 'log-1',
    createdAt: '2026-04-29T16:35:01.000Z',
    service: 'servermon',
    level: 'info',
    eventType: 'servermon.install_queued',
    message: 'ServerMon install queued',
  },
  {
    _id: 'log-2',
    service: 'agent',
    level: 'warn',
    eventType: 'servermon.install.log',
    message: 'No timestamp event',
  },
];

describe('ServerMonInstallLogsPanel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('formats log entries and handles missing timestamps', () => {
    render(<ServerMonInstallLogsPanel logs={baseLogs} error={null} polling={true} />);

    expect(screen.getByText('Install logs')).toBeDefined();
    expect(screen.getByText('running')).toBeDefined();
    expect(screen.getByText(/\[INFO\] servermon\.install_queued/)).toBeDefined();
    expect(screen.getByText(/\[--:--:--\] \[WARN\] servermon\.install\.log/)).toBeDefined();
  });

  it('skips re-formatting log output when polling changes with identical logs', () => {
    const mapSpy = vi.spyOn(baseLogs, 'map');
    const { rerender } = render(
      <ServerMonInstallLogsPanel logs={baseLogs} error={null} polling={true} />
    );

    expect(mapSpy).toHaveBeenCalledTimes(1);

    rerender(<ServerMonInstallLogsPanel logs={baseLogs} error={null} polling={false} />);

    expect(screen.getByText('complete')).toBeDefined();
    expect(mapSpy).toHaveBeenCalledTimes(1);
  });

  it('does not re-run formatting when parent rerenders with unchanged props', () => {
    const mapSpy = vi.spyOn(baseLogs, 'map');
    const { rerender } = render(
      <ServerMonInstallLogsPanel logs={baseLogs} error={null} polling={true} />
    );

    rerender(<ServerMonInstallLogsPanel logs={baseLogs} error={null} polling={true} />);

    expect(mapSpy).toHaveBeenCalledTimes(1);
  });
});
