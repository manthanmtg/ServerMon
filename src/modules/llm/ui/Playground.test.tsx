import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Dashboard } from '@/lib/llm/contract';
import { Context, type Workspace } from './shared';
import { chatSession, forgetChatSessions } from './chatSession';
import { Playground } from './Playground';

const markdownRenderSpy = vi.fn();

vi.mock('react-markdown', () => ({
  default: ({ children }: { children: string }) => {
    markdownRenderSpy(children);
    return <div data-testid="markdown-body">{children}</div>;
  },
}));

vi.mock('remark-gfm', () => ({ default: () => {} }));
vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => false }));

const dashboardFixture: Dashboard = {
  userId: 'user-1',
  presets: [],
  role: 'operator',
  user: 'operator-1',
  now: Date.now(),
  publicUrl: '',
  retention: 30,
  instances: [
    {
      _id: 'host-1',
      name: 'Local',
      serverId: 'hub',
      port: 11434,
      enabled: true,
      maintenance: false,
      maxLoaded: 1,
      ramReserve: 768,
      diskReserve: 1024,
      context: 8192,
      output: 1024,
      temperature: 0.7,
      keep: 5,
      timeout: 180,
      concurrency: 1,
      queue: 8,
      provider: 'ollama',
      models: [
        {
          name: 'demo:latest',
          digest: 'sha256:demo',
          size: 1024,
          modified: '2026-01-01T00:00:00Z',
          capabilities: ['completion'],
          loaded: true,
        },
      ],
    },
  ],
  active: {},
  endpoints: [],
  keys: [],
  jobs: [],
  events: [],
  samples: [],
  servers: [],
};

function renderPlayground() {
  const workspace: Workspace = {
    d: dashboardFixture,
    go: vi.fn(),
    target: {},
    admin: false,
    operator: true,
    busy: false,
    run: vi.fn(async () => undefined),
    page: 0,
    setPage: vi.fn(),
  };
  return render(
    <Context.Provider value={workspace}>
      <Playground />
    </Context.Provider>
  );
}

describe('Playground performance optimizations', () => {
  beforeEach(() => {
    markdownRenderSpy.mockClear();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          run: 'run-1',
          running: false,
          error: '',
          history: [{ role: 'user', content: 'First prompt' }],
          answer: {
            role: 'assistant',
            content: 'First assistant answer',
            metrics: { prompt: 10, tokens: 20, speed: 50 },
          },
        })
      )
    );
  });

  afterEach(() => {
    cleanup();
    forgetChatSessions();
    vi.unstubAllGlobals();
  });

  it('skips re-rendering historical Markdown messages on composer typing and unchanged history updates', async () => {
    renderPlayground();

    await waitFor(() => expect(screen.getByText('First assistant answer')).toBeVisible());
    expect(markdownRenderSpy).toHaveBeenCalledTimes(1);

    const composer = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(composer, { target: { value: 'Drafting a follow-up' } });
    fireEvent.change(composer, { target: { value: 'Drafting a follow-up message' } });

    expect(composer).toHaveValue('Drafting a follow-up message');
    expect(markdownRenderSpy).toHaveBeenCalledTimes(1);

    const session = chatSession('user-1', 'host-1demo:latest');
    act(() => {
      session.update({
        running: true,
        messages: [
          { role: 'user', content: 'First prompt' },
          {
            role: 'assistant',
            content: 'First assistant answer',
            metrics: { prompt: 10, tokens: 20, speed: 50 },
          },
          { role: 'user', content: 'Second prompt' },
          { role: 'assistant', content: 'Streaming reply', partial: true },
        ],
      });
    });

    expect(screen.getByText('Streaming reply')).toBeVisible();
    expect(markdownRenderSpy).toHaveBeenCalledTimes(2);
    expect(markdownRenderSpy).toHaveBeenLastCalledWith('Streaming reply');
  });

  it('restores the selected prompt and truncates subsequent messages on edit and resend', async () => {
    renderPlayground();

    await waitFor(() => expect(screen.getByText('First assistant answer')).toBeVisible());

    fireEvent.click(screen.getByRole('button', { name: 'Edit and resend' }));

    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('First prompt');
    expect(screen.queryByText('First assistant answer')).toBeNull();
  });
});
