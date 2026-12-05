'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Globe, RefreshCw, Square } from 'lucide-react';

type Action = Record<string, string | number>;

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
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Browser request failed.');
    return result;
  }, []);

  const send = useCallback(
    (payload: Action) => {
      queue.current = queue.current.then(async () => {
        try {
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
        const result = await response.json();
        if ([401, 403, 404].includes(response.status)) {
          setId('');
          throw new Error(result.error || 'Browser session ended.');
        }
        if (!response.ok) throw new Error(result.error || 'Could not refresh the browser view.');
        if (!stopped) {
          setImage(`data:image/jpeg;base64,${result.image}`);
          if (!editingUrl.current) setUrl(result.url === 'about:blank' ? '' : result.url);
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
    try {
      const result = await action({ action: 'start' });
      setId(result.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Chromium.');
    } finally {
      setBusy(false);
    }
  }
  async function stop() {
    setBusy(true);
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
          <button
            className="rounded-md border px-4 py-2 text-sm"
            onClick={() => void stop()}
            disabled={busy}
          >
            <Square className="mr-2 inline h-4 w-4" />
            End session
          </button>
        ) : (
          <button
            className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground"
            onClick={() => void start()}
            disabled={busy}
          >
            {busy ? 'Starting…' : 'Start browser'}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="rounded-md border border-red-500/40 p-3 text-sm text-red-500">
          {error}
        </p>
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
            <button
              type="button"
              aria-label="Back"
              className="rounded p-2 hover:bg-accent"
              onClick={() => send({ action: 'back' })}
            >
              <ArrowLeft size={18} />
            </button>
            <button
              type="button"
              aria-label="Forward"
              className="rounded p-2 hover:bg-accent"
              onClick={() => send({ action: 'forward' })}
            >
              <ArrowRight size={18} />
            </button>
            <button
              type="button"
              aria-label="Reload"
              className="rounded p-2 hover:bg-accent"
              onClick={() => send({ action: 'reload' })}
            >
              <RefreshCw size={18} />
            </button>
            <label className="flex min-w-40 flex-1 items-center gap-2 rounded-md border px-3">
              <Globe size={16} />
              <span className="sr-only">Web address</span>
              <input
                className="w-full bg-transparent py-2 text-sm outline-none"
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
            <button className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">
              Go
            </button>
          </form>
          <div
            className="bg-neutral-900"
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
              <div className="flex aspect-[8/5] items-center justify-center text-sm text-white">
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
