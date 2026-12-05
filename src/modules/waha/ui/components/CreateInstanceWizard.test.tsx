import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import CreateInstanceWizard, { MAX_POLLS } from './CreateInstanceWizard';

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

const renderWizard = () =>
  render(<CreateInstanceWizard open onOpenChange={() => {}} onCompleted={() => {}} />);

const walkToDeploy = () => {
  fireEvent.click(screen.getByRole('button', { name: /deploy new container/i }));
  fireEvent.change(screen.getByLabelText(/instance name/i), { target: { value: 'Waha' } });
  fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
  fireEvent.change(screen.getByLabelText(/host port/i), { target: { value: '3001' } });
  fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
  fireEvent.click(screen.getByRole('button', { name: /create & deploy/i }));
};

describe('CreateInstanceWizard', () => {
  it('walks mode → identity → container → review and submits deploy', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          { instance: { id: 'inst-1', apiKey: 'newkey123', name: 'Waha', slug: 'waha' } },
          201
        )
      )
      .mockResolvedValue(jsonResponse({ accepted: true }, 202));
    renderWizard();

    fireEvent.click(screen.getByRole('button', { name: /deploy new container/i }));
    fireEvent.change(screen.getByLabelText(/instance name/i), { target: { value: 'Waha' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.change(screen.getByLabelText(/host port/i), { target: { value: '3001' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.click(screen.getByRole('button', { name: /create & deploy/i }));

    await waitFor(() => expect(screen.getByText(/newkey123/)).toBeInTheDocument());
    const createCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/instances'));
    expect(createCall).toBeDefined();
    expect(JSON.parse(createCall![1].body as string)).toEqual({
      mode: 'deploy',
      name: 'Waha',
      port: 3001,
      bindAll: false,
      notes: '',
    });
    expect(
      fetchMock.mock.calls.some((c) => String(c[0]).includes('/instances/inst-1/deploy'))
    ).toBe(true);
  });

  it('keeps connect mode available', () => {
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: /connect existing/i }));
    expect(screen.getByLabelText(/instance name/i)).toBeInTheDocument();
  });

  it('shows deploy failure status', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ instance: { id: 'inst-1', apiKey: 'k' } }, 201))
      .mockResolvedValue(jsonResponse({ accepted: true }, 202))
      .mockResolvedValue(
        jsonResponse({
          instances: [
            {
              id: 'inst-1',
              name: 'Waha',
              slug: 'waha',
              enabled: true,
              apiKeyMasked: 'x',
              deployment: { managed: true, status: 'failed' },
              lastHealthAt: null,
              lastHealthy: false,
              lastError: null,
              createdAt: '',
              updatedAt: '',
              baseUrl: 'http://x',
            },
          ],
        })
      );
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: /deploy new container/i }));
    fireEvent.change(screen.getByLabelText(/instance name/i), { target: { value: 'Waha' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.change(screen.getByLabelText(/host port/i), { target: { value: '3001' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.click(screen.getByRole('button', { name: /create & deploy/i }));
    await waitFor(() => expect(screen.getByText(/deploy failed/i)).toBeInTheDocument());
  });

  it('surfaces a deploy error when the deploy request fails after creation', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ instance: { id: 'inst-1', apiKey: 'k' } }, 201))
      .mockResolvedValueOnce(jsonResponse({ error: 'Deploy endpoint exploded' }, 500));
    const onCompleted = vi.fn();
    render(<CreateInstanceWizard open onOpenChange={() => {}} onCompleted={onCompleted} />);
    walkToDeploy();
    await waitFor(() => expect(screen.getByText('Deploy endpoint exploded')).toBeInTheDocument());
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls).toHaveLength(2);
  });

  it('surfaces a deploy error when the deploy request throws after creation', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ instance: { id: 'inst-1', apiKey: 'k' } }, 201))
      .mockRejectedValueOnce(new Error('Network unreachable'));
    const onCompleted = vi.fn();
    render(<CreateInstanceWizard open onOpenChange={() => {}} onCompleted={onCompleted} />);
    walkToDeploy();
    await waitFor(() => expect(screen.getByText('Network unreachable')).toBeInTheDocument());
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls).toHaveLength(2);
  });

  it('polls until running, signals completion, and stops polling', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ instance: { id: 'inst-1', apiKey: 'k' } }, 201))
      .mockResolvedValueOnce(jsonResponse({ accepted: true }, 202))
      .mockResolvedValue(
        jsonResponse({
          instances: [
            {
              id: 'inst-1',
              name: 'Waha',
              slug: 'waha',
              enabled: true,
              apiKeyMasked: 'x',
              deployment: { managed: true, status: 'running' },
              lastHealthAt: null,
              lastHealthy: true,
              lastError: null,
              createdAt: '',
              updatedAt: '',
              baseUrl: 'http://x',
            },
          ],
        })
      );
    const onCompleted = vi.fn();
    render(<CreateInstanceWizard open onOpenChange={() => {}} onCompleted={onCompleted} />);
    walkToDeploy();
    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Running')).toBeInTheDocument();
    const callsAfterRunning = fetchMock.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fetchMock.mock.calls.length).toBe(callsAfterRunning);
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it('connect mode hands off to the connect dialog via onRequestConnect with the name', () => {
    const onRequestConnect = vi.fn();
    render(
      <CreateInstanceWizard
        open
        onOpenChange={() => {}}
        onCompleted={() => {}}
        onRequestConnect={onRequestConnect}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /connect existing/i }));
    fireEvent.change(screen.getByLabelText(/instance name/i), { target: { value: 'Legacy' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.click(screen.getByRole('button', { name: /create instance/i }));
    expect(onRequestConnect).toHaveBeenCalledTimes(1);
    expect(onRequestConnect).toHaveBeenCalledWith('Legacy');
  });

  it('blocks Escape and overlay dismissal on the progress step so the one-time key survives', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ instance: { id: 'inst-1', apiKey: 'newkey123' } }, 201))
      .mockResolvedValue(jsonResponse({ accepted: true }, 202));
    const onOpenChange = vi.fn();
    render(<CreateInstanceWizard open onOpenChange={onOpenChange} onCompleted={() => {}} />);
    walkToDeploy();
    await waitFor(() => expect(screen.getByText(/newkey123/)).toBeInTheDocument());

    // Escape is honored by the Dialog via a window keydown listener.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByText(/newkey123/)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();

    // Overlay dismissal is also suppressed while the key is on screen.
    fireEvent.mouseDown(screen.getByTestId('dialog-backdrop'));
    expect(screen.getByText(/newkey123/)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();

    // The explicit Close button still closes the wizard.
    fireEvent.click(screen.getByRole('button', { name: /^close$/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('stays dismissible on earlier wizard steps', () => {
    const onOpenChange = vi.fn();
    render(<CreateInstanceWizard open onOpenChange={onOpenChange} onCompleted={() => {}} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('stops polling after the cap and reports a still-pending deployment', async () => {
    // A cold deploy pulls the image for minutes; 20 × 2s (40s) exhausted while
    // the deploy was still pending, so the cap is 90 polls (~3 min at 2s).
    expect(MAX_POLLS).toBe(90);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ instance: { id: 'inst-1', apiKey: 'k' } }, 201))
      .mockResolvedValue(jsonResponse({ accepted: true }, 202));
    // Fake timers: 90 polls at 10ms would take ~1s of real time with racy
    // timing; advancing the fake clock makes the exhaustion deterministic.
    vi.useFakeTimers();
    try {
      const onCompleted = vi.fn();
      render(
        <CreateInstanceWizard
          open
          onOpenChange={() => {}}
          onCompleted={onCompleted}
          pollIntervalMs={10}
        />
      );
      walkToDeploy();
      // Flush the create → deploy → first poll chain, then advance the fake
      // clock until the terminal state. advanceTimersByTimeAsync also awaits
      // pending promise flushes between advances; each advance is wrapped in
      // act so React processes the polled state updates.
      const advance = async (ms: number) => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      };
      await advance(0);
      for (let i = 0; i < MAX_POLLS + 2 && !screen.queryByText(/still pending/i); i += 1) {
        await advance(10);
      }
      expect(screen.getByText(/still pending/i)).toBeInTheDocument();
      expect(onCompleted).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  }, 15000);

  it('stops polling with a distinct message when the instance was deleted', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ instance: { id: 'inst-1', apiKey: 'k' } }, 201))
      .mockResolvedValueOnce(jsonResponse({ accepted: true }, 202))
      .mockResolvedValue(jsonResponse({ instances: [] }));
    const onCompleted = vi.fn();
    render(
      <CreateInstanceWizard
        open
        onOpenChange={() => {}}
        onCompleted={onCompleted}
        pollIntervalMs={10}
      />
    );
    walkToDeploy();
    await waitFor(() => expect(screen.getByText('Instance was deleted')).toBeInTheDocument());
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/still pending/i)).not.toBeInTheDocument();
  });

  it('renders field errors from a failed create and stays on review', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: 'Validation failed', details: { port: ['Invalid port'] } }, 400)
    );
    renderWizard();
    walkToDeploy();
    await waitFor(() => expect(screen.getByText('port: Invalid port')).toBeInTheDocument());
    expect(screen.getByText('Validation failed')).toBeInTheDocument();
    // The wizard must not advance to the progress step on a failed create.
    expect(screen.queryByText(/deployment in progress/i)).not.toBeInTheDocument();
  });

  it('shows a tag-only placeholder for the image field', () => {
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: /deploy new container/i }));
    fireEvent.change(screen.getByLabelText(/instance name/i), { target: { value: 'Waha' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    expect(screen.getByPlaceholderText('latest')).toBeInTheDocument();
  });
});
