import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { forgetChatSessions } from './chatSession';
import LLMPage from './LLMPage';

vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => true }));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  });
  vi.stubGlobal('localStorage', {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  history.replaceState(null, '', '/llm?view=Playground&keep=1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) =>
      init.method === 'POST'
        ? Response.json({ run: null, running: false, history: [], error: '' })
        : Response.json({
            userId: 'user',
            role: 'operator',
            instances: [
              {
                _id: 'host',
                name: 'Local',
                models: [{ name: 'demo', capabilities: ['completion'] }],
              },
            ],
            active: {},
            endpoints: [],
            jobs: [],
            events: [],
            servers: [],
          })
    )
  );
});

afterEach(() => {
  cleanup();
  forgetChatSessions();
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

it('keeps the mobile composer outside the transcript and allows multiline input', async () => {
  render(<LLMPage />);
  const message = await screen.findByRole('textbox', { name: 'Message' });
  expect(message.closest('[aria-live]')).toBeNull();
  fireEvent.click(screen.getByText('Write a JSON example'));
  await waitFor(() => expect(message).toHaveValue('Write a JSON example'));
  expect(message).toHaveFocus();
  expect(fireEvent.keyDown(message, { key: 'Enter' })).toBe(true);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
});

it('keeps unrelated search parameters and restores chat on history navigation', async () => {
  render(<LLMPage />);
  const nav = within(await screen.findByRole('navigation', { name: 'LLM sections' }));
  fireEvent.click(nav.getByRole('button', { name: 'Instances' }));
  expect(location.search).toBe('?view=Instances&keep=1');
  expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
  history.replaceState(null, '', '/llm?view=Playground&keep=1');
  fireEvent(window, new PopStateEvent('popstate'));
  expect(nav.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-current', 'page');
  expect(await screen.findAllByRole('textbox', { name: 'Message' })).toHaveLength(1);
});

it('recovers a dropped acknowledgement and restores the same chat after a reload', async () => {
  const original = window.fetch;
  let submissions = 0,
    complete = false;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!init.method) return original(url, init);
    const { action } = JSON.parse(String(init.body));
    if (action === 'chat') {
      submissions++;
      throw new TypeError('Load failed');
    }
    if (!submissions) return original(url, init);
    return Response.json({
      run: 'run',
      running: !complete,
      error: '',
      history: [{ role: 'user', content: 'hello' }],
      answer: {
        role: 'assistant',
        partial: !complete,
        content: complete ? 'Finished in background' : 'Partial reply',
      },
    });
  });
  const view = render(<LLMPage />);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Message' }), {
    target: { value: 'hello' },
  });
  const send = screen.getByRole('button', { name: 'Send' });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  expect(await screen.findByText('Partial reply', {}, { timeout: 3000 })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
  view.unmount();
  forgetChatSessions();
  complete = true;
  render(<LLMPage />);
  expect(await screen.findByText('Finished in background')).toBeVisible();
  expect(screen.getByText('hello')).toBeVisible();
  expect(submissions).toBe(1);
  expect(localStorage.setItem).not.toHaveBeenCalledWith(
    'servermon:llm:user:hostdemo',
    expect.anything()
  );
});

it('shows model management actions directly in the Models tab and disables cancel while cancelling', async () => {
  history.replaceState(null, '', '/llm?view=Models');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? Response.json({ id: 'job-1' })
        : Response.json({
            userId: 'user',
            role: 'operator',
            instances: [
              {
                _id: 'host',
                name: 'Local',
                models: [{ name: 'demo', capabilities: ['completion'] }],
              },
            ],
            active: {},
            endpoints: [],
            jobs: [
              {
                _id: '00000000-0000-4000-8000-000000000001',
                instanceId: 'host',
                op: 'pull',
                model: 'llama3.2:latest',
                actor: 'user',
                state: 'running',
                created: Date.now(),
              },
              {
                _id: '00000000-0000-4000-8000-000000000002',
                instanceId: 'host',
                op: 'pull',
                model: 'qwen2.5:latest',
                actor: 'user',
                state: 'cancelling',
                created: Date.now(),
              },
            ],
            events: [],
            servers: [],
          })
    )
  );
  render(<LLMPage />);
  expect(await screen.findByRole('button', { name: 'Delete' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Update' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Copy' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Customize' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Cancelling…' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  expect(await screen.findByRole('button', { name: 'Confirm delete' })).toBeVisible();
});

it('shows context used and remaining in the Playground footer', async () => {
  const original = window.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      return Response.json({
        run: 'run-ctx',
        running: false,
        error: '',
        history: [{ role: 'user', content: 'hi' }],
        answer: {
          role: 'assistant',
          content: 'Hello!',
          metrics: { prompt: 1200, tokens: 300, speed: 25 },
        },
      });
    }
    return Response.json({
      userId: 'user',
      role: 'operator',
      instances: [
        {
          _id: 'host',
          name: 'Local',
          context: 32000,
          models: [{ name: 'demo', capabilities: ['completion'] }],
        },
      ],
      active: {},
      endpoints: [],
      jobs: [],
      events: [],
      servers: [],
    });
  });
  expect(original).toBeDefined();
  render(<LLMPage />);
  expect(await screen.findByText(/Context 1,500 \/ 32,000 \(5% · 30,500 left\)/)).toBeVisible();
});
