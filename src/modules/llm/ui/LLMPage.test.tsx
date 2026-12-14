import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import LLMPage from './LLMPage';

vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => true }));

beforeEach(() => {
  history.replaceState(null, '', '/llm?view=Playground&keep=1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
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
