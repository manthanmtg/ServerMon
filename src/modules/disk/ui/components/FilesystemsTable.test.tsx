import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FilesystemsTable } from './FilesystemsTable';
import type { SystemMetric } from '@/lib/MetricsContext';

describe('FilesystemsTable', () => {
  const mockDisks: SystemMetric['disks'] = [
    {
      fs: '/dev/disk1',
      type: 'apfs',
      size: 1000000000,
      used: 800000000,
      available: 200000000,
      use: 80,
      mount: '/',
    },
  ];

  const mockSettings = { unitSystem: 'decimal' as const };

  it('renders table headers', () => {
    render(<FilesystemsTable disks={mockDisks} settings={mockSettings} />);
    expect(screen.getByText('Mount')).toBeDefined();
    expect(screen.getByText('Type')).toBeDefined();
    expect(screen.getByText('Usage')).toBeDefined();
    expect(screen.getByText('Free')).toBeDefined();
  });

  it('renders disk information and progress bar', () => {
    render(<FilesystemsTable disks={mockDisks} settings={mockSettings} />);
    expect(screen.getByText('/')).toBeDefined();
    expect(screen.getByText('apfs')).toBeDefined();
    expect(screen.getByText('80.0%')).toBeDefined();
    expect(screen.getByRole('progressbar', { name: '/ space used' })).toBeDefined();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('80');

    // formatBytes(200000000, 'decimal') -> "200 MB"
    expect(screen.getByText(/200.*MB/)).toBeDefined();
    expect(screen.getByText(/20.*free/)).toBeDefined();
  });

  it('uses semantic warning token and tabular numerals for dynamic usage readouts', () => {
    render(<FilesystemsTable disks={mockDisks} settings={mockSettings} />);
    const progressBar = screen.getByRole('progressbar', { name: '/ space used' }).firstElementChild;
    expect(progressBar?.className).toContain('bg-warning');
    expect(progressBar?.className).not.toContain('bg-orange-500');

    expect(screen.getByText('80.0%').className).toContain('tabular-nums');
    expect(screen.getByText(/200.*MB/).className).toContain('tabular-nums');
    expect(screen.getByText(/20.*free/).className).toContain('tabular-nums');
  });

  it('renders empty state', () => {
    render(<FilesystemsTable disks={[]} settings={mockSettings} />);
    expect(screen.getByText(/No active filesystems detected/i)).toBeDefined();
  });
});
