import { expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { WahaInstanceDTO } from '@/modules/waha/types';
import InstanceTable from './InstanceTable';

const instance: WahaInstanceDTO = {
  id: 'inst-1',
  name: 'Primary',
  slug: 'primary',
  baseUrl: 'http://127.0.0.1:3000',
  apiKeyMasked: '••••1234',
  enabled: true,
  deployment: { managed: true, port: 3000, status: 'running', logs: [] },
  lastHealthy: true,
  lastHealthAt: null,
  lastError: null,
  createdAt: '2026-12-04T00:00:00Z',
  updatedAt: '2026-12-04T00:00:00Z',
};

const handlers = {
  onSessions: vi.fn(),
  onEdit: vi.fn(),
  onDelete: vi.fn(),
  onToggleEnabled: vi.fn(),
  onOpenDashboard: vi.fn(),
  onCreate: vi.fn(),
  onDeployWizard: vi.fn(),
};

it('renders instance rows with health and managed badges', () => {
  render(<InstanceTable instances={[instance]} loading={false} {...handlers} />);
  expect(screen.getByText('Primary')).toBeInTheDocument();
  expect(screen.getByText('http://127.0.0.1:3000')).toBeInTheDocument();
  expect(screen.getByText('Managed')).toBeInTheDocument();
  expect(screen.getByText('Healthy')).toBeInTheDocument();
});

it('shows an empty state', () => {
  render(<InstanceTable instances={[]} loading={false} {...handlers} />);
  expect(screen.getByText(/no waha instances/i)).toBeInTheDocument();
});

it('renders a retryable error state instead of the list', () => {
  const onRetry = vi.fn();
  render(
    <InstanceTable
      instances={[instance]}
      loading={false}
      error="DB down"
      onRetry={onRetry}
      {...handlers}
    />
  );
  expect(screen.getByTestId('instances-error')).toHaveTextContent('DB down');
  expect(screen.queryByText('Primary')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /retry/i }));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

it('emits sessions and delete actions', () => {
  render(<InstanceTable instances={[instance]} loading={false} {...handlers} />);
  fireEvent.click(screen.getByRole('button', { name: /sessions/i }));
  expect(handlers.onSessions).toHaveBeenCalledWith(instance);
  fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
  expect(handlers.onDelete).toHaveBeenCalledWith(instance);
});

it('shows a Deploy action and Pending badge for a managed pending row', () => {
  const onDeploy = vi.fn();
  const pendingRow: WahaInstanceDTO = {
    ...instance,
    deployment: { managed: true, port: 3000, status: 'pending', logs: [] },
  };
  render(
    <InstanceTable instances={[pendingRow]} loading={false} onDeploy={onDeploy} {...handlers} />
  );
  expect(screen.getByText('Pending')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^deploy$/i }));
  expect(onDeploy).toHaveBeenCalledWith(pendingRow);
});

it('shows a Deploy action for a managed failed row', () => {
  const failedRow: WahaInstanceDTO = {
    ...instance,
    deployment: { managed: true, port: 3000, status: 'failed', logs: [] },
  };
  render(
    <InstanceTable instances={[failedRow]} loading={false} onDeploy={() => {}} {...handlers} />
  );
  expect(screen.getByRole('button', { name: /^deploy$/i })).toBeInTheDocument();
  expect(screen.getByText('Deploy failed')).toBeInTheDocument();
});

it('hides the Deploy action for non-retryable rows', () => {
  // Managed + running, and unmanaged + failed: neither is retryable.
  const runningRow: WahaInstanceDTO = { ...instance, deployment: instance.deployment };
  const unmanagedFailedRow: WahaInstanceDTO = {
    ...instance,
    id: 'inst-2',
    name: 'External',
    deployment: { managed: false, status: 'failed' },
  };
  render(
    <InstanceTable
      instances={[runningRow, unmanagedFailedRow]}
      loading={false}
      onDeploy={() => {}}
      {...handlers}
    />
  );
  expect(screen.queryByRole('button', { name: /^deploy$/i })).not.toBeInTheDocument();
  expect(screen.queryByText('Deploy failed')).toBeInTheDocument();
});

it('uses responsive mobile card layout and wrapping action containers', () => {
  render(<InstanceTable instances={[instance]} loading={false} {...handlers} />);
  const table = screen.getByRole('table', { name: /waha instances/i });
  expect(table).toHaveClass('max-lg:block');
  const row = table.querySelector('tbody tr');
  expect(row).toHaveClass('max-lg:grid');
  const actions = screen.getByRole('button', { name: /sessions/i }).parentElement;
  expect(actions).toHaveClass('flex-wrap');
});
