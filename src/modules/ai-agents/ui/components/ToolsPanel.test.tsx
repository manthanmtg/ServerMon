import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sortAgentToolCards } from '@/lib/ai-agents/tool-catalog';
import type { AgentsSnapshot, AgentType } from '../../types';
import { buildToolCatalogSummary, buildToolSessionsByType, ToolsPanel } from './ToolsPanel';

const snapshot: AgentsSnapshot = {
  summary: { total: 1, running: 0, idle: 0, waiting: 0, error: 0, completed: 1 },
  sessions: [],
  pastSessions: [
    {
      id: 'codex-session',
      agent: { type: 'codex', displayName: 'Codex', version: '0.125.0' },
      owner: { user: 'alice', pid: 42 },
      environment: { workingDirectory: '/repo', repository: 'repo', host: 'host' },
      lifecycle: {
        startTime: '2026-04-26T10:00:00.000Z',
        lastActivity: '2026-04-26T10:10:00.000Z',
        durationSeconds: 600,
      },
      status: 'completed',
      filesModified: [],
      commandsExecuted: [],
      conversation: [],
      timeline: [],
      logs: [],
    },
  ],
  tools: [
    {
      type: 'codex',
      displayName: 'Codex',
      command: 'codex',
      installed: true,
      version: '0.125.0',
      latestVersion: '0.126.0',
      updateAvailable: true,
      path: '/usr/local/bin/codex',
      checkedAt: '2026-04-26T10:00:00.000Z',
    },
    {
      type: 'claude-code',
      displayName: 'Claude Code',
      command: 'claude',
      installed: false,
      checkedAt: '2026-04-26T10:00:00.000Z',
      error: 'claude: command not found',
    },
  ],
  timestamp: '2026-04-26T10:00:00.000Z',
};

describe('ToolsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ jobs: [] }),
    });
  });

  it('renders a card-only catalog and opens details in a modal', async () => {
    render(<ToolsPanel snapshot={snapshot} />);

    expect(screen.getByText('Tool Catalog')).toBeDefined();
    expect(screen.queryByText('Codex Settings')).toBeNull();
    expect(screen.getByRole('button', { name: /Codex/i })).toBeDefined();
    expect(screen.getByText('update available')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /Codex/i }));

    expect(await screen.findByRole('dialog', { name: /Codex/i })).toBeDefined();
    expect(screen.getByText('Command path')).toBeDefined();
    expect(screen.getByText('/usr/local/bin/codex')).toBeDefined();
    expect(screen.getByText('Recent Codex Sessions')).toBeDefined();
  });

  it('moves focus into the tool modal, exposes accessible console controls, and restores focus on close', async () => {
    render(<ToolsPanel snapshot={snapshot} />);

    const trigger = screen.getByRole('button', { name: /Codex/i });
    trigger.focus();
    fireEvent.click(trigger);

    const closeButton = await screen.findByRole('button', { name: 'Close Codex details' });
    expect(document.activeElement).toBe(closeButton);

    const consoleOutput = screen.getByRole('region', { name: 'Console output' });
    expect(consoleOutput.getAttribute('tabindex')).toBe('0');

    const jobStatus = screen.getByRole('status');
    expect(jobStatus.textContent).toBe('no jobs yet');
    expect(jobStatus.getAttribute('aria-live')).toBe('polite');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Codex/i })).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it('starts an update job from the modal and renders command output', async () => {
    vi.mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ jobs: [] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          job: {
            id: 'job-1',
            toolType: 'codex',
            action: 'update',
            status: 'running',
            output: 'updating codex\n',
          },
        }),
      } as Response)
      .mockResolvedValue({
        ok: true,
        json: async () => ({
          jobs: [
            {
              id: 'job-1',
              toolType: 'codex',
              action: 'update',
              status: 'succeeded',
              output: 'updating codex\ndone\n',
            },
          ],
        }),
      } as Response);

    render(<ToolsPanel snapshot={snapshot} />);
    fireEvent.click(screen.getByRole('button', { name: /Codex/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Update$/i }));

    await waitFor(() => {
      expect(screen.getByText(/updating codex/)).toBeDefined();
      expect(screen.getByText(/done/)).toBeDefined();
    });
  });

  it('retries once on transient 503 when loading tool jobs', async () => {
    vi.mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Service temporarily unavailable' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          jobs: [
            {
              id: 'job-retry',
              toolType: 'codex',
              action: 'update',
              status: 'succeeded',
              output: 'recovered output\n',
            },
          ],
        }),
      } as Response);

    render(<ToolsPanel snapshot={snapshot} />);
    fireEvent.click(screen.getByRole('button', { name: /Codex/i }));

    expect(await screen.findByText(/recovered output/)).toBeDefined();
    expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(2);
  });

  it('surfaces job load errors and recovers when clicking Retry', async () => {
    vi.mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Job store unavailable' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          jobs: [
            {
              id: 'job-after-retry',
              toolType: 'codex',
              action: 'update',
              status: 'succeeded',
              output: 'loaded after retry\n',
            },
          ],
        }),
      } as Response);

    render(<ToolsPanel snapshot={snapshot} />);
    fireEvent.click(screen.getByRole('button', { name: /Codex/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Job store unavailable');

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/loaded after retry/)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('rejects malformed job list payloads with a clear error', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ jobs: [{ id: 'bad-job' }] }),
    } as Response);

    render(<ToolsPanel snapshot={snapshot} />);
    fireEvent.click(screen.getByRole('button', { name: /Codex/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Received an invalid tool jobs response.');
  });

  it('surfaces failed action requests instead of failing silently', async () => {
    vi.mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ jobs: [] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Update command failed to start' }),
      } as Response);

    render(<ToolsPanel snapshot={snapshot} />);
    fireEvent.click(screen.getByRole('button', { name: /Codex/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Update$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Update command failed to start');
  });

  it('derives catalog metrics and selected tool from sorted cards', () => {
    const cards = sortAgentToolCards({
      statuses: snapshot.tools,
      sessionCounts: new Map<AgentType, number>([['codex', 1]]),
    });

    const summary = buildToolCatalogSummary(cards, 'codex');

    expect(summary.selectedTool?.type).toBe('codex');
    expect(summary.installedToolCount).toBe(1);
    expect(summary.configuredToolCount).toBe(1);
    expect(summary.updateCount).toBe(1);
  });

  it('groups active and past sessions by tool type once for card rendering', () => {
    const grouped = buildToolSessionsByType({
      ...snapshot,
      sessions: [
        {
          ...snapshot.pastSessions[0],
          id: 'claude-session',
          agent: { type: 'claude-code', displayName: 'Claude Code', version: '1.0.0' },
          status: 'idle',
        },
      ],
    });

    expect(grouped.get('codex')?.map((session) => session.id)).toEqual(['codex-session']);
    expect(grouped.get('claude-code')?.map((session) => session.id)).toEqual(['claude-session']);
  });
});
