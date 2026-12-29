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

    expect(screen.getByText('Server browser')).toBeTruthy();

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

  it.each([
    [1280, 800],
    [390, 680],
  ])('maps scaled clicks into a %ipx viewport and keeps input ordered', async (width, height) => {
    const actions: unknown[] = [];
    global.fetch = vi.fn(async (_url, init?: RequestInit) => {
      if (!init?.body)
        return mockResponse(200, {
          image: 'ZmFrZQ==',
          url: 'https://example.org/',
          viewport: { width, height },
        });
      const action = JSON.parse(String(init.body));
      actions.push(action);
      return action.action === 'start'
        ? mockResponse(201, { id: 's' })
        : mockResponse(200, { ok: true });
    });
    render(<BrowserPage />);
    fireEvent.change(screen.getByLabelText('Starting address'), {
      target: { value: 'example.org' },
    });
    fireEvent.click(screen.getByText('Start browser'));
    const image = await screen.findByAltText('Remote Chromium page');
    await screen.findByText('Connected');
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(-20, 70, 300, 200));
    fireEvent.click(image, { clientX: 130, clientY: 170, detail: 2 });
    const view = screen.getByRole('application');
    expect(document.activeElement).toBe(view);
    fireEvent.keyDown(view, { key: 'a' });
    fireEvent.paste(view, { clipboardData: { getData: () => 'bc' } });
    fireEvent.keyDown(view, { key: 'Enter' });
    fireEvent.click(image, { clientX: 280, clientY: 270 });
    await waitFor(() =>
      expect(actions.slice(1)).toEqual([
        { action: 'navigate', url: 'example.org', id: 's' },
        { action: 'click', clickCount: 2, x: width / 2, y: height / 2, id: 's' },
        { action: 'text', text: 'abc', id: 's' },
        { action: 'key', key: 'Enter', id: 's' },
        { action: 'click', clickCount: 1, x: width - 1, y: height - 1, id: 's' },
      ])
    );
    fireEvent.keyDown(view, { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByLabelText('Web address'));
    await waitFor(() => expect(actions.at(-1)).toEqual({ action: 'key', key: 'Escape', id: 's' }));
  });

  it('closes a session that finishes starting after leaving', async () => {
    let finish!: (response: Response) => void;
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          finish = resolve;
        })
      )
      .mockResolvedValue(mockResponse(200, { ok: true }));
    global.fetch = fetchMock;
    const { unmount } = render(<BrowserPage />);
    fireEvent.click(screen.getByText('Start browser'));
    unmount();
    finish(mockResponse(201, { id: 'late' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/modules/browser',
        expect.objectContaining({
          keepalive: true,
          body: JSON.stringify({ action: 'stop', id: 'late' }),
        })
      )
    );
  });

  it('recovers from a failed frame and ends immediately when input reports expiration', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(201, { id: 's' }))
      .mockResolvedValueOnce(mockResponse(503, {}))
      .mockResolvedValueOnce(mockResponse(200, { image: 'ZmFrZQ==', url: 'about:blank' }))
      .mockResolvedValueOnce(mockResponse(404, { error: 'Session expired.' }));
    render(<BrowserPage />);
    fireEvent.click(screen.getByText('Start browser'));
    await screen.findByText('Reconnecting…');
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByText('Connected');
    fireEvent.keyDown(screen.getByRole('application'), { key: 'Enter' });
    await screen.findByText('Session expired.');
    expect(screen.queryByRole('application')).toBeNull();
  });

  it('offers setup only on a missing browser and launches the original address after consent', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(503, { code: 'CHROMIUM_MISSING', error: 'Missing' }))
      .mockResolvedValueOnce(mockResponse(200, { ok: true }))
      .mockResolvedValueOnce(mockResponse(201, { id: 's' }))
      .mockResolvedValue(
        mockResponse(200, { ok: true, image: 'ZmFrZQ==', url: 'https://example.org/' })
      );
    global.fetch = fetchMock;
    render(<BrowserPage />);
    fireEvent.change(screen.getByLabelText('Starting address'), {
      target: { value: 'example.org' },
    });
    fireEvent.click(screen.getByText('Start browser'));
    const install = await screen.findByText('Install Chromium');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(install);
    await screen.findByText('Connected');
    const calls = fetchMock.mock.calls.flatMap(([, options]) =>
      options.body ? [JSON.parse(options.body)] : []
    );
    expect(calls.map((call) => call.action)).toEqual(['start', 'install', 'start', 'navigate']);
    expect(calls[3].url).toEqual('example.org');
  });
  it('keeps manual setup and retry available after a failed download', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(503, { code: 'CHROMIUM_MISSING' }))
      .mockResolvedValueOnce(mockResponse(503, { error: 'Download failed' }))
      .mockResolvedValueOnce(mockResponse(503, { error: 'Session limit reached' }));
    render(<BrowserPage />);
    fireEvent.click(screen.getByText('Start browser'));
    fireEvent.click(await screen.findByText('Install Chromium'));
    await screen.findByText('Download failed');
    expect(screen.getByText('SERVERMON_CHROMIUM_PATH')).toBeTruthy();
    fireEvent.click(screen.getByText('Retry launch'));
    await screen.findByText('Session limit reached');
    expect(screen.queryByText('Install Chromium')).toBeNull();
  });

  it('exposes dialog semantics when expanded and hides decorative icons from assistive technology', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(201, { id: 'session-1' }))
      .mockResolvedValueOnce(mockResponse(200, { image: 'ZmFrZQ==', url: 'https://example.com/' }));
    render(<BrowserPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Start browser' }));
    await screen.findByText('Connected');

    const region = screen.getByRole('region', { name: 'Browser session' });
    expect(region.getAttribute('aria-modal')).toBeNull();
    expect(
      Array.from(region.querySelectorAll('svg')).every(
        (icon) => icon.getAttribute('aria-hidden') === 'true'
      )
    ).toBe(true);
    expect(screen.getByRole('status').querySelector('span')?.getAttribute('aria-hidden')).toBe(
      'true'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Expand view' }));
    const dialog = screen.getByRole('dialog', { name: 'Browser session' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: 'Browser session' })).toBeTruthy();
  });
});
