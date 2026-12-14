import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { forgetChatSessions } from './chatSession';
import LLMPage from './LLMPage';

vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => true }));

beforeEach(() => {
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
  expect(message).toHaveValue('Write a JSON example');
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
