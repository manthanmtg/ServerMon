import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { UpdateProgressPanel } from './UpdateProgressPanel';
import type { UpdateRunStatus } from '@/types/updates';

vi.mock('@/components/operations/OperationLogViewer', () => ({
  OperationLogViewer: ({ label }: { label: string }) => <div data-testid="log-viewer">{label}</div>,
}));

const copy = {
  running: 'Updating packages',
  completed: 'Packages updated',
  failed: 'Update failed',
};

const baseRun: UpdateRunStatus = {
  runId: 'run-1',
  timestamp: '2026-12-27T20:00:00.000Z',
  status: 'running',
  pid: 1234,
  exitCode: null,
  startedAt: '2026-12-27T20:00:00.000Z',
};

function renderPanel(phase: 'running' | 'completed' | 'failed', run: UpdateRunStatus) {
  return render(
    <UpdateProgressPanel
      phase={phase}
      activeRun={run}
      copy={copy}
      displayedLog="Installing updates..."
      follow
      onFollowChange={vi.fn()}
      autoscroll
      onAutoscrollChange={vi.fn()}
      wrap={false}
      onWrapChange={vi.fn()}
      onOpenFullscreen={vi.fn()}
      onDismiss={vi.fn()}
    />
  );
}

describe('UpdateProgressPanel accessibility', () => {
  it('exposes labeled region, polite status, progressbar, and hides decorative visuals while running', () => {
    const { container } = renderPanel('running', baseRun);

    expect(screen.getByRole('region', { name: copy.running })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(copy.running);
    expect(screen.getByRole('progressbar', { name: copy.running })).toBeInTheDocument();

    const hiddenIcons = container.querySelectorAll('[aria-hidden="true"]');
    expect(hiddenIcons.length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('svg')?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('announces completion with status semantics and omits progressbar', () => {
    const { container } = renderPanel('completed', {
      ...baseRun,
      status: 'completed',
      exitCode: 0,
      finishedAt: '2026-12-27T20:00:30.000Z',
    });

    expect(screen.getByRole('region', { name: copy.completed })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(copy.completed);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('announces failure with alert semantics and handles skipped/unknown copy', () => {
    const { container, rerender } = renderPanel('failed', {
      ...baseRun,
      status: 'failed',
      exitCode: 1,
      finishedAt: '2026-12-27T20:00:15.000Z',
    });

    expect(screen.getByRole('region', { name: copy.failed })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(copy.failed);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');

    rerender(
      <UpdateProgressPanel
        phase="failed"
        activeRun={{ ...baseRun, status: 'skipped', exitCode: 0 }}
        copy={copy}
        displayedLog=""
        follow
        onFollowChange={vi.fn()}
        autoscroll
        onAutoscrollChange={vi.fn()}
        wrap={false}
        onWrapChange={vi.fn()}
        onOpenFullscreen={vi.fn()}
        onDismiss={vi.fn()}
      />
    );

    expect(screen.getByRole('region', { name: 'Update skipped' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Update skipped');
  });
});
