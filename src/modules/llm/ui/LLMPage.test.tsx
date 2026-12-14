import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
    vi.fn(async () =>
      Response.json({
        userId: 'user',
        role: 'operator',
        instances: [
          { _id: 'host', name: 'Local', models: [{ name: 'demo', capabilities: ['completion'] }] },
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
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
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

it('keeps one request alive across tab changes and a full LLM page remount', async () => {
  const original = window.fetch;
  let finish!: (r: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const post = vi.fn((_init: RequestInit) => pending);
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    init.method === 'POST' ? post(init) : original(url, init)
  );
  const view = render(<LLMPage />);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Message' }), {
    target: { value: 'hello' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  fireEvent.click(screen.getByRole('button', { name: 'Instances' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
  view.unmount();
  expect(post.mock.calls[0][0].signal?.aborted).toBe(false);
  finish(
    new Response(JSON.stringify({ message: { content: 'Finished in background' }, done: true }))
  );
  render(<LLMPage />);
  expect(await screen.findByText('Finished in background')).toBeVisible();
  expect(post).toHaveBeenCalledTimes(1);
  expect(localStorage.setItem).not.toHaveBeenCalled();
});
