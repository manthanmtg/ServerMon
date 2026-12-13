'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Globe, RefreshCw, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

type Action = Record<string, string | number>;

type BrowserApiResult = {
  id?: string;
  image?: string;
  url?: string;
  error?: string;
};

async function parseBrowserResponse(response: Response): Promise<BrowserApiResult> {
  try {
    return (await response.json()) as BrowserApiResult;
  } catch {
    return {};
  }
}

export default function BrowserPage() {
  const [id, setId] = useState('');
  const [url, setUrl] = useState('');
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  const activeId = useRef('');
  const editingUrl = useRef(false);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const action = useCallback(async (payload: Action) => {
    const response = await fetch('/api/modules/browser', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = await parseBrowserResponse(response);
    if (!response.ok) throw new Error(result.error || 'Browser request failed.');
    return result;
  }, []);

  const send = useCallback(
    (payload: Action) => {
      if (!id) return;
      queue.current = queue.current.then(async () => {
        if (!activeId.current) return;
        try {
          setError('');
          await action({ ...payload, id });
        } catch (err: unknown) {
          setError(err instanceof Error ? err.message : 'Browser request failed.');
        }
      });
    },
    [action, id]
  );

  useEffect(() => {
    activeId.current = id;
    if (!id) return;
    let stopped = false;
    let timeout: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch(`/api/modules/browser?id=${encodeURIComponent(id)}`, {
          cache: 'no-store',
        });
        const result = await parseBrowserResponse(response);
        if ([401, 403, 404].includes(response.status)) {
          if (!stopped) {
            setId('');
            setImage('');
            setUrl('');
          }
          throw new Error(result.error || 'Browser session ended.');
        }
        if (!response.ok) throw new Error(result.error || 'Could not refresh the browser view.');
        if (!stopped && result.image) {
          setImage(`data:image/jpeg;base64,${result.image}`);
          if (!editingUrl.current) setUrl(result.url === 'about:blank' ? '' : (result.url ?? ''));
        }
      } catch (err) {
        if (!stopped) {
          setError(err instanceof Error ? err.message : 'Could not refresh the browser view.');
        }
      }
      if (!stopped) timeout = setTimeout(refresh, 700);
    }
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timeout);
    };
  }, [id]);

  useEffect(
    () => () => {
      if (activeId.current)
        void fetch('/api/modules/browser', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'stop', id: activeId.current }),
          keepalive: true,
        });
    },
    []
  );

  async function start() {
    setBusy(true);
    setError('');
    setImage('');
    setUrl('');
    try {
      const result = await action({ action: 'start' });
      if (!result.id) throw new Error('Browser session did not return an ID.');
      setId(result.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Chromium.');
    } finally {
      setBusy(false);
    }
  }
  async function stop() {
    setBusy(true);
    setError('');
    try {
      await action({ action: 'stop', id });
      setId('');
      setImage('');
      setUrl('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not stop Chromium.');
    } finally {
      setBusy(false);
    }
  }
  function coordinates(event: { clientX: number; clientY: number }) {
    const rect = imageRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return {
      x: Math.max(0, Math.min(1280, ((event.clientX - rect.left) * 1280) / rect.width)),
      y: Math.max(0, Math.min(800, ((event.clientY - rect.top) * 800) / rect.height)),
    };
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Server browser</h2>
          <p className="text-sm text-muted-foreground">
            Browse using your server’s network. Sessions are temporary.
          </p>
        </div>
        {id ? (
          <Button type="button" variant="outline" onClick={() => void stop()} loading={busy}>
            {!busy && <Square className="h-4 w-4" />}
            {busy ? 'Ending…' : 'End session'}
          </Button>
        ) : (
          <Button type="button" onClick={() => void start()} loading={busy}>
            {busy ? 'Starting…' : 'Start browser'}
          </Button>
        )}
      </div>
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <span>{error}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Dismiss error"
            onClick={() => setError('')}
            className="h-8 w-8 shrink-0 text-destructive hover:bg-destructive/15 hover:text-destructive"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}
      {id && (
        <div className="overflow-hidden rounded-lg border bg-card">
          <form
            className="flex flex-wrap items-center gap-2 border-b p-3"
            onSubmit={(event) => {
              event.preventDefault();
              editingUrl.current = false;
              send({ action: 'navigate', url });
            }}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Back"
              disabled={busy}
              onClick={() => send({ action: 'back' })}
            >
              <ArrowLeft size={18} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Forward"
              disabled={busy}
              onClick={() => send({ action: 'forward' })}
            >
              <ArrowRight size={18} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Reload"
              disabled={busy}
              onClick={() => send({ action: 'reload' })}
            >
              <RefreshCw size={18} />
            </Button>
            <label className="flex min-w-40 flex-1 items-center gap-2 rounded-md border px-3">
              <Globe size={16} className="shrink-0 text-muted-foreground" />
              <span className="sr-only">Web address</span>
              <input
                className="min-h-[44px] w-full bg-transparent py-2 text-sm outline-none sm:min-h-0"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                onFocus={() => {
                  editingUrl.current = true;
                }}
                onBlur={() => {
                  editingUrl.current = false;
                }}
                placeholder="Enter a web address"
              />
            </label>
            <Button type="submit" disabled={busy}>
              Go
            </Button>
          </form>
          <div
            className="bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            tabIndex={0}
            role="application"
            aria-label="Remote browser. Click to focus, then type to interact."
            onKeyDown={(event) => {
              if (event.key === 'Tab') {
                event.preventDefault();
                send({ action: 'key', key: 'Tab' });
              } else if (
                event.key.length === 1 &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey
              ) {
                event.preventDefault();
                send({ action: 'text', text: event.key });
              } else if (
                [
                  'Enter',
                  'Backspace',
                  'Delete',
                  'Escape',
                  'ArrowUp',
                  'ArrowDown',
                  'ArrowLeft',
                  'ArrowRight',
                  'Home',
                  'End',
                  'PageUp',
                  'PageDown',
                ].includes(event.key)
              ) {
                event.preventDefault();
                send({ action: 'key', key: event.key });
              }
            }}
            onWheel={(event) => {
              const point = coordinates(event);
              if (point)
                send({
                  action: 'scroll',
                  ...point,
                  deltaX: Math.max(-1000, Math.min(1000, event.deltaX)),
                  deltaY: Math.max(-1000, Math.min(1000, event.deltaY)),
                });
            }}
          >
            {image ? (
              <Image
                ref={imageRef}
                width={1280}
                height={800}
                unoptimized
                src={image}
                alt="Remote Chromium page"
                draggable={false}
                className="block h-auto w-full"
                onClick={(event) => {
                  const point = coordinates(event);
                  if (point) send({ action: 'click', ...point });
                }}
              />
            ) : (
              <div className="flex aspect-[8/5] items-center justify-center text-sm text-muted-foreground">
                Connecting to Chromium…
              </div>
            )}
          </div>
        </div>
      )}
      {!id && (
        <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          Start a session to open Chromium on this server.
        </div>
      )}
    </div>
  );
}
