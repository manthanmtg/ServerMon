import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import * as utils from '@/lib/utils';
import type { ServiceUnit } from '../../types';
import { ServicesTable } from './ServicesTable';

vi.mock('./ServiceLogPanel', () => ({
  ServiceLogPanel: ({ serviceName }: { serviceName: string }) => (
    <div data-testid={`logs-${serviceName}`} />
  ),
}));

const services: ServiceUnit[] = [
  {
    name: 'nginx.service',
    description: 'Nginx HTTP Server',
    loadState: 'loaded',
    activeState: 'active',
    subState: 'running',
    type: 'simple',
    mainPid: 1234,
    cpuPercent: 0.5,
    memoryBytes: 1024 * 1024 * 50,
    memoryPercent: 1.2,
    uptimeSeconds: 3600,
    restartCount: 0,
    enabled: true,
    unitFileState: 'enabled',
    fragmentPath: '/lib/systemd/system/nginx.service',
  },
  {
    name: 'mongodb.service',
    description: 'MongoDB Database',
    loadState: 'loaded',
    activeState: 'inactive',
    subState: 'dead',
    type: 'forking',
    mainPid: 0,
    cpuPercent: 0,
    memoryBytes: 0,
    memoryPercent: 0,
    uptimeSeconds: 0,
    restartCount: 0,
    enabled: false,
    unitFileState: 'disabled',
    fragmentPath: '/lib/systemd/system/mongodb.service',
  },
];

describe('ServicesTable', () => {
  it('renders service rows and dispatches row actions', () => {
    const onRunAction = vi.fn();

    render(
      <ServicesTable
        services={services}
        totalServices={2}
        expandedService={null}
        pendingAction={null}
        sortField="name"
        sortDir="asc"
        onToggleExpanded={vi.fn()}
        onToggleSort={vi.fn()}
        onRunAction={onRunAction}
      />
    );

    expect(screen.getByText('nginx.service')).toBeDefined();
    expect(screen.getByText('mongodb.service')).toBeDefined();
    expect(screen.getByText('Showing 2 of 2 services')).toBeDefined();

    const inactiveRow = screen.getByText('mongodb.service').closest('tr');
    expect(inactiveRow).not.toBeNull();

    fireEvent.click(within(inactiveRow!).getByTitle('Start'));

    expect(onRunAction).toHaveBeenCalledWith('mongodb.service', 'start');
  });

  it('keeps service action buttons touch-friendly on small screens', () => {
    render(
      <ServicesTable
        services={services}
        totalServices={2}
        expandedService={null}
        pendingAction={null}
        sortField="name"
        sortDir="asc"
        onToggleExpanded={vi.fn()}
        onToggleSort={vi.fn()}
        onRunAction={vi.fn()}
      />
    );

    const activeRow = screen.getByText('nginx.service').closest('tr');
    expect(activeRow).not.toBeNull();

    for (const title of ['Stop', 'Restart', 'Disable']) {
      expect(within(activeRow!).getByTitle(title).className).toContain('min-h-11');
      expect(within(activeRow!).getByTitle(title).className).toContain('min-w-11');
    }
  });

  it('skips re-rendering unaffected rows when expanding another service', () => {
    const formatBytesSpy = vi.spyOn(utils, 'formatBytes');
    const onToggleExpanded = vi.fn();
    const onToggleSort = vi.fn();
    const onRunAction = vi.fn();

    const { rerender } = render(
      <ServicesTable
        services={services}
        totalServices={2}
        expandedService={null}
        pendingAction={null}
        sortField="name"
        sortDir="asc"
        onToggleExpanded={onToggleExpanded}
        onToggleSort={onToggleSort}
        onRunAction={onRunAction}
      />
    );

    expect(formatBytesSpy).toHaveBeenCalledTimes(1);

    rerender(
      <ServicesTable
        services={services}
        totalServices={2}
        expandedService="mongodb.service"
        pendingAction={null}
        sortField="name"
        sortDir="asc"
        onToggleExpanded={onToggleExpanded}
        onToggleSort={onToggleSort}
        onRunAction={onRunAction}
      />
    );

    expect(screen.getByTestId('logs-mongodb.service')).toBeDefined();
    expect(formatBytesSpy).toHaveBeenCalledTimes(1);
    formatBytesSpy.mockRestore();
  });

  it('matches pendingAction for service names containing colons and disables all row actions', () => {
    const colonService: ServiceUnit = {
      ...services[0],
      name: 'worker:primary.service',
    };

    render(
      <ServicesTable
        services={[colonService, services[1]]}
        totalServices={2}
        expandedService={null}
        pendingAction="worker:primary.service:restart"
        sortField="name"
        sortDir="asc"
        onToggleExpanded={vi.fn()}
        onToggleSort={vi.fn()}
        onRunAction={vi.fn()}
      />
    );

    const targetRow = screen.getByText('worker:primary.service').closest('tr');
    const otherRow = screen.getByText('mongodb.service').closest('tr');

    expect(within(targetRow!).getByTitle('Restart').getAttribute('disabled')).toBe('');
    expect(within(targetRow!).getByTitle('Restart').getAttribute('aria-busy')).toBe('true');
    expect(within(otherRow!).getByTitle('Start').getAttribute('disabled')).toBe('');
    expect(within(otherRow!).getByTitle('Start').getAttribute('aria-busy')).toBeNull();
  });
});
