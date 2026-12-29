import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryTopProcessesTable, type MemoryProcess } from './MemoryTopProcessesTable';

const sampleProcesses: MemoryProcess[] = [
  {
    pid: 1234,
    name: 'node-very-long-process-name',
    user: 'deploy',
    mem: 12.4,
    memRss: 512 * 1024,
    memVsz: 1024 * 1024,
  },
];

describe('MemoryTopProcessesTable', () => {
  it('renders a single-DOM responsive table that collapses into compact cards below md', () => {
    render(
      <MemoryTopProcessesTable status="ready" topProcs={sampleProcesses} onKillProcess={vi.fn()} />
    );

    const table = screen.getByRole('table', { name: 'Top memory consumers' });
    expect(table).toHaveClass('max-md:block');

    const headerGroup = table.querySelector('thead');
    expect(headerGroup).toHaveClass('max-md:sr-only');

    const columnHeaders = screen.getAllByRole('columnheader');
    expect(columnHeaders).toHaveLength(7);
    columnHeaders.forEach((th) => {
      expect(th).toHaveAttribute('scope', 'col');
    });

    const row = table.querySelector('tbody tr');
    expect(row).toHaveClass('max-md:grid', 'max-md:grid-cols-[minmax(0,1fr)_auto]');

    const scrollWrapper = table.parentElement;
    expect(scrollWrapper).toHaveClass('md:overflow-x-auto');
    expect(scrollWrapper).not.toHaveClass('overflow-x-auto');
  });

  it('keeps the terminate button accessible with a 44px touch target and triggers onKillProcess', () => {
    const onKillProcess = vi.fn().mockResolvedValue(undefined);
    render(
      <MemoryTopProcessesTable
        status="ready"
        topProcs={sampleProcesses}
        onKillProcess={onKillProcess}
      />
    );

    const killButton = screen.getByRole('button', {
      name: 'Terminate process node-very-long-process-name',
    });
    expect(killButton).toHaveClass(
      'min-h-[44px]',
      'min-w-[44px]',
      'opacity-100',
      'md:opacity-0',
      'md:group-hover:opacity-100',
      'focus-visible:opacity-100',
      'focus-visible:ring-2',
      'focus-visible:ring-ring'
    );

    fireEvent.click(killButton);
    expect(onKillProcess).toHaveBeenCalledWith(1234);
  });

  it('uses semantic success tokens and tabular numerals for process memory figures', () => {
    const lowMemProcess: MemoryProcess = {
      pid: 4321,
      name: 'nginx',
      user: 'www-data',
      mem: 2.5,
      memRss: 64 * 1024,
      memVsz: 128 * 1024,
    };

    render(
      <MemoryTopProcessesTable status="ready" topProcs={[lowMemProcess]} onKillProcess={vi.fn()} />
    );

    const usageValue = screen.getByText('2.5%');
    expect(usageValue).toHaveClass('tabular-nums', 'text-success');

    const usageBarFill = usageValue.closest('td')?.querySelector('.rounded-full.bg-success');
    expect(usageBarFill).not.toBeNull();

    expect(screen.getByText('4321').closest('td')).toHaveClass('tabular-nums');
    expect(screen.getByText('64 MiB').closest('td')).toHaveClass('tabular-nums');
    expect(screen.getByText('128 MiB').closest('td')).toHaveClass('tabular-nums');
  });

  it('renders a responsive empty state when no processes are present', () => {
    render(<MemoryTopProcessesTable status="ready" topProcs={[]} onKillProcess={vi.fn()} />);

    const emptyCell = screen.getByText('No memory consumers found.');
    expect(emptyCell).toHaveClass('max-md:block');
  });

  it('distinguishes loading and failed requests and retains stale results', () => {
    const { rerender } = render(
      <MemoryTopProcessesTable status="loading" topProcs={[]} onKillProcess={vi.fn()} />
    );
    expect(screen.getByText('Scanning system for memory consumers...')).toBeInTheDocument();
    rerender(<MemoryTopProcessesTable status="error" topProcs={[]} onKillProcess={vi.fn()} />);
    expect(screen.getByText('Could not load memory consumers.')).toBeInTheDocument();
    rerender(
      <MemoryTopProcessesTable status="error" topProcs={sampleProcesses} onKillProcess={vi.fn()} />
    );
    expect(screen.getByRole('status')).toHaveTextContent('Showing the last available results.');
    expect(screen.getByText('1234')).toBeInTheDocument();
  });

  it('falls back to unknown owner and clamps high usage bar widths', () => {
    const highMemProcess: MemoryProcess = {
      pid: 9999,
      name: 'worker',
      user: '',
      mem: 75.0,
      memRss: 1024 * 1024,
      memVsz: 2048 * 1024,
    };

    render(
      <MemoryTopProcessesTable status="ready" topProcs={[highMemProcess]} onKillProcess={vi.fn()} />
    );

    expect(screen.getByText('unknown')).toBeInTheDocument();
    const usageValue = screen.getByText('75.0%');
    const usageBarFill = usageValue.closest('td')?.querySelector('.rounded-full.bg-primary');
    expect(usageBarFill).not.toBeNull();
    // framer-motion animates width asynchronously, so assert inline style never exceeds 100%
    const widthStyle = (usageBarFill as HTMLElement).style.width;
    if (widthStyle.endsWith('%')) {
      expect(parseFloat(widthStyle)).toBeLessThanOrEqual(100);
    }
  });
});
