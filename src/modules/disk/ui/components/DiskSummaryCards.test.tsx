import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DiskSummaryCards } from './DiskSummaryCards';
import type { SystemMetric } from '@/lib/MetricsContext';

const disk = {
  fs: '/dev/disk1',
  type: 'ext4',
  size: 1_000_000_000,
  used: 500_000_000,
  available: 500_000_000,
  use: 50,
  mount: '/',
} satisfies SystemMetric['disks'][number];

describe('DiskSummaryCards', () => {
  it('lets the total activity footer wrap instead of clipping on narrow screens', () => {
    render(
      <DiskSummaryCards
        disks={[disk]}
        drives={[{ size: disk.size }]}
        primaryDisk={disk}
        settings={{ unitSystem: 'decimal' }}
        totalIORead={9_876_543_210}
        totalIOWrite={1_234_567_890}
      />
    );

    const totalActivity = screen.getByText('Total Activity:').parentElement;

    expect(totalActivity?.className).toContain('flex-wrap');
    expect(totalActivity?.className).not.toContain('whitespace-nowrap');
    expect(totalActivity?.className).not.toContain('overflow-hidden');
  });

  it('uses semantic theme tokens and tabular numerals for dynamic readouts', () => {
    const highUseDisk = { ...disk, use: 82 };
    render(
      <DiskSummaryCards
        disks={[highUseDisk]}
        drives={[{ size: highUseDisk.size }]}
        primaryDisk={highUseDisk}
        settings={{ unitSystem: 'decimal' }}
        totalIORead={2_000}
        totalIOWrite={3_000}
      />
    );

    const progressBar = screen.getByRole('progressbar').firstElementChild;
    expect(progressBar?.className).toContain('bg-warning');
    expect(progressBar?.className).not.toContain('bg-orange-500');

    const readBadge = screen.getByLabelText('Read');
    const writeBadge = screen.getByLabelText('Write');
    expect(readBadge.className).toContain('text-success');
    expect(readBadge.className).not.toContain('emerald');
    expect(writeBadge.className).toContain('text-primary');
    expect(writeBadge.className).not.toContain('blue');

    expect(screen.getByText('82.0%').className).toContain('tabular-nums');
    expect(screen.getByText('1').className).toContain('tabular-nums');
  });
});
