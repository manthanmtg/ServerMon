import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AIRunnerWidget from './AIRunnerWidget';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AIRunnerWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/modules/ai-runner/runs/active')) {
        return jsonResponse([
          { _id: 'run-1', promptContent: 'Run nightly checks', status: 'running' },
        ]);
      }
      if (url.includes('/api/modules/ai-runner/runs?limit=5')) {
        return jsonResponse({
          runs: [
            { _id: 'run-1', promptContent: 'Run nightly checks', status: 'running' },
            { _id: 'run-2', promptContent: 'Audit disk usage', status: 'completed' },
          ],
        });
      }
      return jsonResponse([]);
    }) as typeof fetch;
  });

  it('renders active runs, recent runs, and empty schedule state', async () => {
    render(<AIRunnerWidget />);

    await waitFor(() => expect(screen.getByText('AI Runner')).toBeTruthy());
    expect(screen.getByText('1 active')).toBeTruthy();
    expect(screen.getByText('Run nightly checks')).toBeTruthy();
    expect(screen.getByText('Audit disk usage')).toBeTruthy();
    expect(screen.getByText('None')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows empty activity state when requests succeed with no runs', async () => {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/modules/ai-runner/runs?limit=5')) {
        return jsonResponse({ runs: [] });
      }
      return jsonResponse([]);
    }) as typeof fetch;

    render(<AIRunnerWidget />);

    expect(await screen.findByText('No AI runner activity yet')).toBeTruthy();
    expect(screen.getByText('idle')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows a retryable error instead of empty state when all requests fail', async () => {
    let shouldFail = true;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (shouldFail) throw new Error('network down');
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/modules/ai-runner/runs?limit=5')) {
        return jsonResponse({ runs: [] });
      }
      return jsonResponse([]);
    }) as typeof fetch;

    render(<AIRunnerWidget />);

    expect(await screen.findByRole('status')).toHaveTextContent('Unable to load AI runner data.');
    expect(screen.queryByText('No AI runner activity yet')).toBeNull();
    expect(screen.getByText('—')).toBeTruthy();

    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByText('No AI runner activity yet')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps healthy sections visible when recent runs returns an invalid payload', async () => {
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/modules/ai-runner/runs/active')) {
        return jsonResponse([{ _id: 'run-1', promptContent: 'Active task', status: 'running' }]);
      }
      if (url.includes('/api/modules/ai-runner/runs?limit=5')) {
        return jsonResponse({ runs: 'not-an-array' });
      }
      return jsonResponse([]);
    }) as typeof fetch;

    render(<AIRunnerWidget />);

    expect(await screen.findByRole('status')).toHaveTextContent('Unable to load recent runs.');
    expect(screen.getByText('1 active')).toBeTruthy();
    expect(screen.getByText('None')).toBeTruthy();
    expect(screen.queryByText('No AI runner activity yet')).toBeNull();
  });

  it('retains loaded data when a manual retry fails', async () => {
    let failNext = false;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/modules/ai-runner/runs/active')) {
        return failNext
          ? new Response(null, { status: 500 })
          : jsonResponse([{ _id: 'run-1', promptContent: 'Active task', status: 'running' }]);
      }
      if (url.includes('/api/modules/ai-runner/runs?limit=5')) {
        return new Response(null, { status: 500 });
      }
      return failNext ? new Response(null, { status: 500 }) : jsonResponse([]);
    }) as typeof fetch;

    render(<AIRunnerWidget />);
    expect(await screen.findByRole('status')).toHaveTextContent('Unable to load recent runs.');
    expect(screen.getByText('1 active')).toBeTruthy();

    failNext = true;
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Unable to refresh AI runner data. Showing previous data.'
    );
    expect(screen.getByText('1 active')).toBeTruthy();
  });

  it('aborts in-flight requests on unmount', () => {
    const signals: AbortSignal[] = [];
    global.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    }) as typeof fetch;

    const { unmount } = render(<AIRunnerWidget />);
    expect(signals.length).toBeGreaterThanOrEqual(3);
    unmount();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
});
