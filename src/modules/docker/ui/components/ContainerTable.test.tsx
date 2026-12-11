import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ContainerTable } from './ContainerTable';
import type { DockerSnapshot } from '../../types';

const baseSnapshot: DockerSnapshot = {
  source: 'docker',
  daemonReachable: true,
  daemon: {
    name: 'local-engine',
    serverVersion: '26.0.0',
    apiVersion: '1.45',
    operatingSystem: 'Linux',
    architecture: 'x86_64',
    containersRunning: 1,
    containersStopped: 1,
    containersPaused: 0,
    storageDriver: 'overlay2',
  },
  diskUsage: {
    imagesBytes: 0,
    containersBytes: 0,
    volumesBytes: 0,
    buildCacheBytes: 0,
    totalBytes: 0,
    usedPercent: 0,
  },
  containers: [
    {
      id: 'container-1',
      name: 'web-server',
      image: 'nginx:latest',
      state: 'running',
      status: 'Up 2 hours',
      createdAt: '2026-12-11T15:00:00.000Z',
      ports: ['80:80'],
      networks: ['bridge'],
      mounts: [{ source: '/host', destination: '/app', mode: 'rw', rw: true }],
      env: ['NODE_ENV=production'],
      restartCount: 0,
      cpuPercent: 4.2,
      memoryPercent: 10.5,
      memoryUsageBytes: 64 * 1024 * 1024,
      memoryLimitBytes: 512 * 1024 * 1024,
      blockReadBytes: 1024,
      blockWriteBytes: 2048,
      networkInBytes: 512,
      networkOutBytes: 256,
    },
    {
      id: 'container-2',
      name: 'db-server',
      image: 'postgres:16',
      state: 'exited',
      status: 'Exited (0)',
      createdAt: '2026-12-11T14:00:00.000Z',
      ports: ['5432:5432'],
      networks: ['bridge'],
      mounts: [],
      env: [],
      restartCount: 1,
      cpuPercent: 0,
      memoryPercent: 0,
      memoryUsageBytes: 0,
      memoryLimitBytes: 512 * 1024 * 1024,
      blockReadBytes: 0,
      blockWriteBytes: 0,
      networkInBytes: 0,
      networkOutBytes: 0,
    },
  ],
  images: [],
  volumes: [],
  networks: [],
  events: [],
  alerts: [],
  history: [],
  timestamp: '2026-12-11T17:00:00.000Z',
};

describe('ContainerTable', () => {
  it('renders containers and scopes expansion and pending state to the targeted row', () => {
    const onExpand = vi.fn();
    const onAction = vi.fn();
    const onLogs = vi.fn();
    const onExec = vi.fn();

    const { rerender } = render(
      <ContainerTable
        snapshot={baseSnapshot}
        expandedId={null}
        pendingActionId={null}
        onExpand={onExpand}
        onAction={onAction}
        onLogs={onLogs}
        onExec={onExec}
      />
    );

    expect(screen.getByText('web-server')).toBeInTheDocument();
    expect(screen.getByText('db-server')).toBeInTheDocument();
    expect(screen.queryByText('Live metrics')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand details for web-server' }));
    expect(onExpand).toHaveBeenCalledWith('container-1');

    rerender(
      <ContainerTable
        snapshot={baseSnapshot}
        expandedId="container-1"
        pendingActionId="container-2"
        onExpand={onExpand}
        onAction={onAction}
        onLogs={onLogs}
        onExec={onExec}
      />
    );

    expect(screen.getByText('Live metrics')).toBeInTheDocument();
    expect(screen.getByText('NODE_ENV=production')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove container db-server' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove container web-server' })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse details for web-server' }));
    expect(onExpand).toHaveBeenCalledWith(null);
  });
});
