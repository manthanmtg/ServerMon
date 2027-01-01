import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/toast';
import SelfServicePage from './SelfServicePage';

vi.mock('./components/TemplateCatalog', () => ({
  TemplateCatalog: () => <div>Catalog View</div>,
}));

vi.mock('./components/InstallHistory', () => ({
  InstallHistory: () => <div>History View</div>,
}));

describe('SelfServicePage accessibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('announces the loading state while fetching templates', async () => {
    let resolveFetch!: (value: Response) => void;
    global.fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    render(
      <ToastProvider>
        <SelfServicePage />
      </ToastProvider>
    );

    const status = screen.getByRole('status', { name: 'Loading templates' });
    expect(status).toBeInTheDocument();

    resolveFetch(Response.json({ templates: [] }));
    await waitFor(() => {
      expect(screen.getByText('Catalog View')).toBeInTheDocument();
    });
  });

  it('clears loading and reports a timed-out catalog request', async () => {
    global.fetch = vi.fn().mockRejectedValue(new DOMException('Request timed out', 'TimeoutError'));

    render(
      <ToastProvider>
        <SelfServicePage />
      </ToastProvider>
    );

    expect(await screen.findByText('Catalog View')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading templates' })).not.toBeInTheDocument();
    expect(await screen.findByText('Request timed out')).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/self-service/templates',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it('exposes labeled view navigation with pressed states and decorative icons hidden', async () => {
    global.fetch = vi.fn().mockResolvedValue(Response.json({ templates: [] }));

    render(
      <ToastProvider>
        <SelfServicePage />
      </ToastProvider>
    );

    await screen.findByText('Catalog View');

    const nav = screen.getByRole('navigation', { name: 'Self-service views' });
    const catalogBtn = screen.getByRole('button', { name: 'Catalog' });
    const historyBtn = screen.getByRole('button', { name: 'History' });

    expect(nav).toContainElement(catalogBtn);
    expect(nav).toContainElement(historyBtn);
    expect(catalogBtn).toHaveAttribute('type', 'button');
    expect(historyBtn).toHaveAttribute('type', 'button');
    expect(catalogBtn).toHaveAttribute('aria-pressed', 'true');
    expect(historyBtn).toHaveAttribute('aria-pressed', 'false');

    const icons = nav.querySelectorAll('svg');
    expect(icons).toHaveLength(2);
    for (const icon of icons) {
      expect(icon).toHaveAttribute('aria-hidden', 'true');
    }

    fireEvent.click(historyBtn);

    expect(await screen.findByText('History View')).toBeInTheDocument();
    expect(catalogBtn).toHaveAttribute('aria-pressed', 'false');
    expect(historyBtn).toHaveAttribute('aria-pressed', 'true');
  });
});
