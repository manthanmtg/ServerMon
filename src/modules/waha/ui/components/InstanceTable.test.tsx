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

it('emits sessions and delete actions', () => {
  render(<InstanceTable instances={[instance]} loading={false} {...handlers} />);
  fireEvent.click(screen.getByRole('button', { name: /sessions/i }));
  expect(handlers.onSessions).toHaveBeenCalledWith(instance);
  fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
  expect(handlers.onDelete).toHaveBeenCalledWith(instance);
});
