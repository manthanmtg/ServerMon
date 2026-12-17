import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DatabasesExplorerPage from './DatabasesExplorerPage';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
it('opens Explorer only on request and posts a ticket without embedding sidecar content', async () => {
  const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
  const doc = document.implementation.createHTMLDocument();
  const tab = { opener: window, document: doc, close: vi.fn() };
  const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      grant: { url: 'https://isolated.example.org/exchange', ticket: 'once' },
    }),
  });
  try {
    render(<DatabasesExplorerPage databaseId="db-1" />);
    expect(global.fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open Explorer' }));
    await screen.findByText(/Explorer opened/);
    expect(open).toHaveBeenCalled();
    expect(tab.opener).toBeNull();
    expect(submit).toHaveBeenCalled();
    expect(doc.forms[0].method).toBe('post');
    expect(doc.forms[0].action).toBe('https://isolated.example.org/exchange');
    expect(document.querySelector('iframe')).toBeNull();
  } finally {
    vi.restoreAllMocks();
  }
});
