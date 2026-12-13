import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ImgHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BrowserPage from './BrowserPage';

vi.mock('next/image', () => ({
  default: ({
    src,
    alt,
    unoptimized: _unoptimized,
    ...props
  }: {
    src: string;
    alt: string;
    unoptimized?: boolean;
    [key: string]: unknown;
  }) => (
    // eslint-disable-next-line @next/next/no-img-element -- Mock next/image in jsdom unit tests.
    <img src={src} alt={alt} {...(props as ImgHTMLAttributes<HTMLImageElement>)} />
  ),
}));

function mockResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('BrowserPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('starts a session, renders the remote screenshot, and stops cleanly', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(201, { id: 'session-1' }))
      .mockResolvedValueOnce(mockResponse(200, { image: 'ZmFrZQ==', url: 'https://example.com/' }))
      .mockResolvedValueOnce(mockResponse(200, { ok: true }));
    global.fetch = fetchMock;

    render(<BrowserPage />);

    expect(screen.getByText('Start a session to open Chromium on this server.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Start browser' }));

    await waitFor(() => {
      expect(screen.getByAltText('Remote Chromium page')).toBeTruthy();
    });

    expect((screen.getByPlaceholderText('Enter a web address') as HTMLInputElement).value).toBe(
      'https://example.com/'
    );

    fireEvent.click(screen.getByRole('button', { name: 'End session' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Start browser' })).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/modules/browser',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'stop', id: 'session-1' }),
      })
    );
  });

  it('clears stale error alerts on subsequent actions and allows dismissing errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(201, { id: 'session-1' }))
      .mockResolvedValueOnce(mockResponse(200, { image: 'ZmFrZQ==', url: 'about:blank' }))
      .mockResolvedValueOnce(mockResponse(400, { error: 'Enter a valid web address.' }))
      .mockResolvedValueOnce(mockResponse(200, { ok: true }));
    global.fetch = fetchMock;

    render(<BrowserPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Start browser' }));
    await waitFor(() => expect(screen.getByAltText('Remote Chromium page')).toBeTruthy());

    const input = screen.getByPlaceholderText('Enter a web address');
    fireEvent.change(input, { target: { value: 'notaurl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Enter a valid web address.');
    });

    fireEvent.change(input, { target: { value: 'https://example.org' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));

    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('resets session state on 404 expiration and allows dismissing the error', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(201, { id: 'session-1' }))
      .mockResolvedValueOnce(mockResponse(404, { error: 'Browser session has expired.' }));
    global.fetch = fetchMock;

    render(<BrowserPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Start browser' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Browser session has expired.');
    });

    expect(screen.getByRole('button', { name: 'Start browser' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss error' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
