import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import GitHistoryModal, { formatCommitDate } from './GitHistoryModal';
import { GitCommitList } from './GitCommitList';

const mockToast = vi.fn();

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return {
    ...actual,
    createPortal: (node: React.ReactNode) => node,
  };
});

vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

const commits = [
  {
    hash: 'abcdef1234567890',
    author: 'Ada Lovelace',
    authorEmail: 'ada@example.com',
    date: '2026-04-26T12:00:00.000Z',
    subject: 'Improve terminal rendering',
    body: 'Keep rendering stable.',
  },
  {
    hash: '1234567890abcdef',
    author: 'Grace Hopper',
    authorEmail: 'grace@example.com',
    date: '2026-04-25T12:00:00.000Z',
    subject: 'Document file browser shortcuts',
    body: 'Clarify navigation commands.',
  },
];

describe('GitHistoryModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn(),
      },
    });

    global.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (body.action === 'diff') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, result: '+added line' }),
        } as Response;
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, result: commits }),
      } as Response;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes modal controls with accessible names and keyboard-reachable actions', async () => {
    render(<GitHistoryModal root="/repo" onClose={vi.fn()} />);

    expect(screen.getByRole('dialog', { name: 'Git Repository History' })).toHaveAttribute(
      'aria-modal',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Close git history' })).toBeDefined();
    expect(screen.getByRole('searchbox', { name: 'Search git commits' })).toBeDefined();

    const commitButton = await screen.findByRole('button', {
      name: /view commit abcdef1: Improve terminal rendering/i,
    });
    fireEvent.click(commitButton);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Copy commit hash abcdef1234567890' })
      ).toBeDefined();
    });
  });

  it('filters commits with a normalized search query', async () => {
    render(<GitHistoryModal root="/repo" onClose={vi.fn()} />);

    await screen.findByRole('button', {
      name: /view commit abcdef1: Improve terminal rendering/i,
    });

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search git commits' }), {
      target: { value: '  terminal  ' },
    });

    expect(
      screen.getByRole('button', { name: /view commit abcdef1: Improve terminal rendering/i })
    ).toBeDefined();
    expect(
      screen.queryByRole('button', {
        name: /view commit 1234567: Document file browser shortcuts/i,
      })
    ).toBeNull();
    expect(screen.getByText('Showing 1 commits')).toBeDefined();
  });

  it('keeps the last verified commits visible when a refreshed history request fails', async () => {
    vi.mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, result: commits }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Git service is temporarily unavailable' }),
      } as Response);

    render(<GitHistoryModal root="/repo" onClose={vi.fn()} />);

    await screen.findByRole('button', {
      name: /view commit abcdef1: Improve terminal rendering/i,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Show commits from 7 Days' }));

    await screen.findByText('Git service is temporarily unavailable');

    expect(
      screen.getByRole('button', {
        name: /view commit abcdef1: Improve terminal rendering/i,
      })
    ).toBeDefined();
    expect(screen.getByText('Showing 2 commits')).toBeDefined();
  });

  it('shows an error alert with retry when loading a commit diff fails', async () => {
    vi.mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, result: commits }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Unable to read commit diff' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, result: '+recovered line' }),
      } as Response);

    render(<GitHistoryModal root="/repo" onClose={vi.fn()} />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: /view commit abcdef1: Improve terminal rendering/i,
      })
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Failed to load commit diff');
    expect(alert).toHaveTextContent('Unable to read commit diff');

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('+recovered line')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows an empty diff message when a commit has no file changes', async () => {
    vi.mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, result: commits }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, result: '' }),
      } as Response);

    render(<GitHistoryModal root="/repo" onClose={vi.fn()} />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: /view commit abcdef1: Improve terminal rendering/i,
      })
    );

    expect(await screen.findByText('No file changes in this commit')).toBeDefined();
  });

  it('ignores stale diff responses when switching commits quickly', async () => {
    let resolveFirstDiff!: (res: Response) => void;
    let resolveSecondDiff!: (res: Response) => void;

    vi.mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, result: commits }),
      } as Response)
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirstDiff = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveSecondDiff = resolve;
          })
      );

    render(<GitHistoryModal root="/repo" onClose={vi.fn()} />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: /view commit abcdef1: Improve terminal rendering/i,
      })
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: /view commit 1234567: Document file browser shortcuts/i,
      })
    );

    resolveSecondDiff({
      ok: true,
      status: 200,
      json: async () => ({ success: true, result: '+second commit diff' }),
    } as Response);

    expect(await screen.findByText('+second commit diff')).toBeDefined();

    resolveFirstDiff({
      ok: true,
      status: 200,
      json: async () => ({ success: true, result: '+stale first commit diff' }),
    } as Response);

    await waitFor(() => {
      expect(screen.getByText('+second commit diff')).toBeDefined();
      expect(screen.queryByText('+stale first commit diff')).toBeNull();
    });
  });

  it('formats empty, invalid, and valid commit dates with the shared formatter', () => {
    expect(formatCommitDate('')).toBe('No date');
    expect(formatCommitDate('not-a-date')).toBe('Invalid Date');
    expect(formatCommitDate('2026-04-26T12:00:00.000Z')).toContain('2026');
  });

  it('skips re-rendering GitCommitList when props are unchanged', () => {
    const onSelectCommit = vi.fn();
    const formatDate = vi.fn((dateStr: string) => dateStr);
    const { rerender } = render(
      <GitCommitList
        commits={commits}
        selectedHash={null}
        loading={false}
        onSelectCommit={onSelectCommit}
        formatDate={formatDate}
      />
    );

    expect(formatDate).toHaveBeenCalledTimes(commits.length);

    rerender(
      <GitCommitList
        commits={commits}
        selectedHash={null}
        loading={false}
        onSelectCommit={onSelectCommit}
        formatDate={formatDate}
      />
    );

    expect(formatDate).toHaveBeenCalledTimes(commits.length);
  });
});
