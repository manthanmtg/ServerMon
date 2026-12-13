import { createElement, type ImgHTMLAttributes } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RunDetailDrawer } from './RunDetailDrawer';
import type { AIRunnerRunDTO } from '../../types';

vi.mock('next/image', () => ({
  default: (props: ImgHTMLAttributes<HTMLImageElement>) =>
    createElement('span', { 'data-next-image-alt': props.alt }),
}));

const baseRun: AIRunnerRunDTO = {
  _id: 'run-1',
  agentProfileId: 'profile-1',
  promptContent: 'Review the repo and report issues.',
  workingDirectory: '/root/repos/ServerMon',
  command: 'codex "$PROMPT"',
  status: 'running',
  stdout: 'clean output',
  stderr: '',
  rawOutput: 'raw output',
  queuedAt: '2026-04-21T17:59:35.000Z',
  startedAt: '2026-04-21T18:00:00.000Z',
  triggeredBy: 'manual',
};

describe('RunDetailDrawer', () => {
  it('shows a single accessible live output pane with independent controls', () => {
    const drawer = (run: AIRunnerRunDTO) => (
      <RunDetailDrawer
        run={run}
        historyDetailSection="output"
        onSectionChange={vi.fn()}
        onClose={vi.fn()}
        onRerun={vi.fn()}
        onKill={vi.fn()}
        onOpenPrompt={vi.fn()}
        onOpenSchedule={vi.fn()}
        getRunDisplayName={() => 'Test run'}
        profileName="Codex"
        promptSourceName="Inline prompt"
        scheduleName="Not scheduled"
      />
    );

    const { rerender } = render(drawer(baseRun));
    expect(screen.getByRole('dialog', { name: 'Test run' })).toBeVisible();
    expect(screen.getByText('raw output')).toBeInTheDocument();
    expect(screen.queryByText('Clean output')).not.toBeInTheDocument();
    expect(screen.queryByText('Raw output')).not.toBeInTheDocument();
    expect(screen.getByRole('log', { name: 'AI run output' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Follow live output' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Autoscroll output' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Follow live output' }));
    rerender(drawer({ ...baseRun, rawOutput: 'more output' }));
    expect(screen.getByRole('log')).toHaveTextContent('raw output');
    rerender(drawer({ ...baseRun, status: 'completed', rawOutput: 'final output' }));
    expect(screen.getByRole('log')).toHaveTextContent('final output');
    expect(screen.queryByRole('button', { name: 'Follow live output' })).toBeNull();
  });

  it('resets output preferences when a different run opens', () => {
    const { rerender } = render(
      <RunDetailDrawer
        run={baseRun}
        historyDetailSection="output"
        onSectionChange={vi.fn()}
        onClose={vi.fn()}
        onRerun={vi.fn()}
        onKill={vi.fn()}
        onOpenPrompt={vi.fn()}
        onOpenSchedule={vi.fn()}
        getRunDisplayName={() => 'Test run'}
        profileName="Codex"
        promptSourceName="Inline prompt"
        scheduleName="Not scheduled"
      />
    );

    const toggle = screen.getByRole('button', { name: 'Autoscroll output' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    rerender(
      <RunDetailDrawer
        run={{ ...baseRun, _id: 'run-2' }}
        historyDetailSection="output"
        onSectionChange={vi.fn()}
        onClose={vi.fn()}
        onRerun={vi.fn()}
        onKill={vi.fn()}
        onOpenPrompt={vi.fn()}
        onOpenSchedule={vi.fn()}
        getRunDisplayName={() => 'Second run'}
        profileName="Codex"
        promptSourceName="Inline prompt"
        scheduleName="Not scheduled"
      />
    );
    expect(screen.getByRole('button', { name: 'Autoscroll output' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('keeps section tabs and run actions in separate toolbar rows', () => {
    render(
      <RunDetailDrawer
        run={{ ...baseRun, promptId: 'prompt-1', scheduleId: 'schedule-1' }}
        historyDetailSection="summary"
        onSectionChange={vi.fn()}
        onClose={vi.fn()}
        onRerun={vi.fn()}
        onKill={vi.fn()}
        onOpenPrompt={vi.fn()}
        onOpenSchedule={vi.fn()}
        getRunDisplayName={() => 'Test run'}
        profileName="Codex"
        promptSourceName="Fix tests"
        scheduleName="Weekday run"
      />
    );

    const tabRow = screen.getByRole('button', { name: 'Summary' }).closest('[aria-label]');
    const actionRow = screen.getByRole('button', { name: 'Open Schedule' }).closest('[aria-label]');

    expect(tabRow).toHaveAttribute('aria-label', 'Run detail sections');
    expect(actionRow).toHaveAttribute('aria-label', 'Run detail actions');
    expect(actionRow).not.toBe(tabRow);
    expect(actionRow).toHaveClass('justify-end');
  });

  it('uses the shared right-side drawer and closes on Escape', () => {
    const onClose = vi.fn();
    render(
      <RunDetailDrawer
        run={baseRun}
        historyDetailSection="summary"
        onSectionChange={vi.fn()}
        onClose={onClose}
        onRerun={vi.fn()}
        onKill={vi.fn()}
        onOpenPrompt={vi.fn()}
        onOpenSchedule={vi.fn()}
        getRunDisplayName={() => 'Test run'}
        profileName="Codex"
        promptSourceName="Inline prompt"
        scheduleName="Not scheduled"
      />
    );

    expect(screen.getByRole('dialog', { name: 'Test run' })).toHaveClass('right-0');
    expect(screen.getByRole('button', { name: 'Close Test run' })).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('locks body scrolling while the drawer is open and restores it on close', () => {
    const originalOverflow = document.body.style.overflow;
    const { unmount } = render(
      <RunDetailDrawer
        run={baseRun}
        historyDetailSection="output"
        onSectionChange={vi.fn()}
        onClose={vi.fn()}
        onRerun={vi.fn()}
        onKill={vi.fn()}
        onOpenPrompt={vi.fn()}
        onOpenSchedule={vi.fn()}
        getRunDisplayName={() => 'Test run'}
        profileName="Codex"
        promptSourceName="Inline prompt"
        scheduleName="Not scheduled"
      />
    );

    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe(originalOverflow);
  });

  it('shows the richer timing metadata for scheduled runs', () => {
    render(
      <RunDetailDrawer
        run={{
          ...baseRun,
          scheduleId: 'schedule-1',
          scheduledFor: '2026-04-21T17:59:00.000Z',
          queuedAt: '2026-04-21T17:59:00.000Z',
          dispatchedAt: '2026-04-21T18:36:45.000Z',
          lastError: 'Transient worker issue',
          triggeredBy: 'schedule',
        }}
        historyDetailSection="summary"
        onSectionChange={vi.fn()}
        onClose={vi.fn()}
        onRerun={vi.fn()}
        onKill={vi.fn()}
        onOpenPrompt={vi.fn()}
        onOpenSchedule={vi.fn()}
        getRunDisplayName={() => 'Test run'}
        profileName="Codex"
        promptSourceName="Inline prompt"
        scheduleName="Weekday run"
      />
    );

    expect(screen.getByText('Duration')).toBeInTheDocument();
    expect(screen.getByText('Weekday run')).toBeInTheDocument();
    expect(
      screen.getByText('Late dispatch usually means ServerMon was unavailable')
    ).toBeInTheDocument();
  });

  it('switches between combined fallback, stdout, and stderr output streams', () => {
    const { rerender } = render(
      <RunDetailDrawer
        run={{
          ...baseRun,
          status: 'completed',
          rawOutput: '',
          stdout: 'line from stdout',
          stderr: 'line from stderr',
        }}
        historyDetailSection="output"
        onSectionChange={vi.fn()}
        onClose={vi.fn()}
        onRerun={vi.fn()}
        onKill={vi.fn()}
        onOpenPrompt={vi.fn()}
        onOpenSchedule={vi.fn()}
        getRunDisplayName={() => 'Test run'}
        profileName="Codex"
        promptSourceName="Inline prompt"
        scheduleName="Not scheduled"
      />
    );

    const log = screen.getByRole('log', { name: 'AI run output' });
    expect(log).toHaveTextContent('line from stdout');
    expect(log).toHaveTextContent('line from stderr');
    expect(screen.getByText('stdout then stderr')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Wrap output' }));
    expect(log).toHaveTextContent('line from stdout');
    expect(log).toHaveTextContent('line from stderr');

    const streamSelect = screen.getByLabelText('Output stream');
    fireEvent.change(streamSelect, { target: { value: 'stdout' } });
    expect(screen.getByRole('log', { name: 'AI run output' })).toHaveTextContent(
      'line from stdout'
    );
    expect(screen.getByRole('log', { name: 'AI run output' })).not.toHaveTextContent(
      'line from stderr'
    );
    expect(screen.getByText('Captured output tail')).toBeInTheDocument();

    fireEvent.change(streamSelect, { target: { value: 'stderr' } });
    expect(screen.getByRole('log', { name: 'AI run output' })).toHaveTextContent(
      'line from stderr'
    );
    expect(screen.getByRole('log', { name: 'AI run output' })).not.toHaveTextContent(
      'line from stdout'
    );

    rerender(
      <RunDetailDrawer
        run={{
          ...baseRun,
          status: 'completed',
          rawOutput: '',
          stdout: 'line from stdout',
          stderr: '',
        }}
        historyDetailSection="output"
        onSectionChange={vi.fn()}
        onClose={vi.fn()}
        onRerun={vi.fn()}
        onKill={vi.fn()}
        onOpenPrompt={vi.fn()}
        onOpenSchedule={vi.fn()}
        getRunDisplayName={() => 'Test run'}
        profileName="Codex"
        promptSourceName="Inline prompt"
        scheduleName="Not scheduled"
      />
    );
    expect(screen.getByText('No output was captured for this stream.')).toBeInTheDocument();
  });
});
