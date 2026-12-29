'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  Keyboard,
  Maximize,
  Minimize,
  RefreshCw,
  Square,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BrowserError, getFrame, request, type BrowserAction } from './browser-api';
import { RemoteView } from './RemoteView';

interface Props {
  id: string;
  initialAddress: string;
  stopping: boolean;
  onEnd: () => void;
  onExpired: (message: string) => void;
}

export function BrowserSession({ id, initialAddress, stopping, onEnd, onExpired }: Props) {
  const [frame, setFrame] = useState<Awaited<ReturnType<typeof getFrame>>>();
  const [draft, setDraft] = useState<string | null>(initialAddress || null);
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [text, setText] = useState('');
  const address = useRef<HTMLInputElement>(null);
  const initial = useRef(initialAddress);
  const queue = useRef(Promise.resolve());
  const queued = useRef<BrowserAction | null>(null);
  const live = useRef(false);
  const refresh = useRef(() => {});
  const revision = useRef(0);
  const waitingForPage = useRef(false);

  const send = useCallback(
    (payload: BrowserAction) => {
      if (!live.current) return;
      // Merge adjacent unsent events so slow connections don't leave clicks waiting behind a wheel gesture.
      const last = queued.current;
      if (
        last?.action === 'text' &&
        payload.action === 'text' &&
        last.text.length + payload.text.length <= 4096
      ) {
        last.text += payload.text;
        return;
      }
      if (last?.action === 'scroll' && payload.action === 'scroll') {
        last.deltaX = Math.max(-1000, Math.min(1000, last.deltaX + payload.deltaX));
        last.deltaY = Math.max(-1000, Math.min(1000, last.deltaY + payload.deltaY));
        last.x = payload.x;
        last.y = payload.y;
        return;
      }
      queued.current = payload;
      const navigation = ['navigate', 'back', 'forward', 'reload'].includes(payload.action);
      if (navigation) setNavigating(true);
      queue.current = queue.current.then(async () => {
        if (queued.current === payload) queued.current = null;
        if (!live.current) return;
        try {
          setError('');
          await request({ ...payload, id });
          if (!live.current) return;
          if (navigation) {
            revision.current++;
            waitingForPage.current = true;
          }
          refresh.current();
        } catch (err) {
          if (!live.current) return;
          if (err instanceof BrowserError && err.ended) {
            live.current = false;
            onExpired(err.message);
          } else setError(err instanceof Error ? err.message : 'Browser request failed.');
        } finally {
          if (live.current && navigation && !waitingForPage.current) setNavigating(false);
        }
      });
    },
    [id, onExpired]
  );

  useEffect(() => {
    if (stopping) return;
    live.current = true;
    let timer: ReturnType<typeof setTimeout>;
    let pending = false;
    let requested = false;
    let scheduled = false;
    const controller = new AbortController();
    const { signal } = controller;
    async function poll() {
      clearTimeout(timer);
      scheduled = false;
      if (document.hidden || signal.aborted || !live.current) return;
      if (pending) {
        requested = true;
        return;
      }
      pending = true;
      const before = revision.current;
      let delay = 700;
      try {
        const next = await getFrame(id, signal);
        if (!signal.aborted && live.current && before === revision.current) {
          if (waitingForPage.current) {
            waitingForPage.current = false;
            setDraft(null);
            setNavigating(false);
          }
          setFrame(next);
          setRetrying(false);
        }
      } catch (err) {
        if (signal.aborted || !live.current) return;
        if (err instanceof BrowserError && err.ended) {
          live.current = false;
          onExpired(err.message);
          return;
        }
        waitingForPage.current = false;
        setNavigating(false);
        setRetrying(true);
        delay = 2000;
      } finally {
        pending = false;
        if (!signal.aborted && live.current && !document.hidden)
          timer = setTimeout(poll, requested ? 60 : delay);
        requested = false;
      }
    }
    function wake() {
      if (pending) {
        requested = !document.hidden;
        return;
      }
      if (scheduled && !document.hidden) return;
      clearTimeout(timer);
      scheduled = !document.hidden;
      if (scheduled) timer = setTimeout(poll, 40);
    }
    refresh.current = wake;
    document.addEventListener('visibilitychange', wake);
    if (initial.current) {
      send({ action: 'navigate', url: initial.current });
      initial.current = '';
    } else address.current?.focus({ preventScroll: true });
    void poll();
    return () => {
      live.current = false;
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [id, onExpired, send, stopping]);

  useEffect(() => {
    if (!expanded) return;
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) setExpanded(false);
    }
    window.addEventListener('keydown', escape);
    return () => {
      document.body.style.overflow = old;
      window.removeEventListener('keydown', escape);
    };
  }, [expanded]);

  const url = draft ?? frame?.url ?? '';
  const blocked = stopping || navigating;
  return (
    <section
      aria-label="Browser session"
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded ? true : undefined}
      className={
        expanded ? 'fixed inset-0 z-[100] flex flex-col overflow-auto bg-background p-2' : 'min-w-0'
      }
    >
      <div className="@container shrink-0 overflow-hidden rounded-xl border border-border bg-card text-card-foreground">
        <form
          className="flex flex-wrap items-center gap-1 @max-[19rem]:gap-0 border-b border-border p-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!blocked && url.trim()) send({ action: 'navigate', url: url.trim() });
          }}
        >
          {(
            [
              ['back', 'Back', ArrowLeft],
              ['forward', 'Forward', ArrowRight],
              ['reload', 'Reload', RefreshCw],
            ] as const
          ).map(([action, label, Icon]) => (
            <Button
              key={action}
              variant="ghost"
              size="icon"
              type="button"
              aria-label={label}
              title={label}
              disabled={blocked}
              onClick={() => send({ action })}
            >
              <Icon size={17} aria-hidden="true" />
            </Button>
          ))}
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-background pl-3 focus-within:ring-2 focus-within:ring-primary @max-[46rem]:order-first @max-[46rem]:basis-full">
            <Globe size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
            <input
              ref={address}
              aria-label="Web address"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={2048}
              placeholder="Enter a web address"
              className="min-h-11 w-full min-w-0 bg-transparent outline-none sm:text-sm"
              value={url}
              disabled={blocked}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setDraft(null);
                  e.currentTarget.blur();
                }
              }}
            />
            <Button
              type="submit"
              variant="ghost"
              className="min-h-11 text-primary"
              disabled={blocked || !url.trim()}
            >
              Go
            </Button>
          </div>
          <div className="ml-auto flex items-center gap-1 @max-[19rem]:gap-0">
            {(
              [
                ['Type text', Keyboard, keyboard, () => setKeyboard(!keyboard)],
                [
                  zoom ? 'Fit to width' : 'Actual size',
                  zoom ? ZoomOut : ZoomIn,
                  zoom,
                  () => setZoom(!zoom),
                ],
                [
                  expanded ? 'Exit expanded view' : 'Expand view',
                  expanded ? Minimize : Maximize,
                  expanded,
                  () => setExpanded(!expanded),
                ],
              ] as const
            ).map(([label, Icon, pressed, toggle]) => (
              <Button
                key={label}
                type="button"
                size="icon"
                variant="ghost"
                title={label}
                aria-label={label}
                aria-pressed={pressed}
                onClick={toggle}
              >
                <Icon size={17} aria-hidden="true" />
              </Button>
            ))}
          </div>
        </form>
        {keyboard && (
          <form
            className="flex flex-wrap items-center gap-2 border-b border-border p-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (text) {
                send({ action: 'text', text });
                setText('');
              }
            }}
          >
            <input
              type="text"
              autoFocus
              spellCheck={false}
              autoComplete="off"
              aria-label="Text to send"
              placeholder="Type here"
              value={text}
              maxLength={4096}
              onChange={(e) => setText(e.target.value)}
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 outline-none focus-visible:ring-2 focus-visible:ring-primary sm:text-sm"
            />
            <Button type="submit" disabled={!text || stopping}>
              Send
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={stopping}
              onClick={() => send({ action: 'key', key: 'Enter' })}
            >
              Enter
            </Button>
          </form>
        )}
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 bg-destructive/5 pl-3 text-sm text-destructive"
          >
            <span className="wrap-anywhere">{error}</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Dismiss error"
              onClick={() => setError('')}
            >
              <X size={16} aria-hidden="true" />
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-1 text-xs text-muted-foreground">
          <span role="status" className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`size-2 rounded-full ${retrying ? 'bg-warning' : !frame || navigating || stopping ? 'bg-primary' : 'bg-success'}`}
            />
            {stopping
              ? 'Ending…'
              : retrying
                ? 'Reconnecting…'
                : navigating
                  ? 'Loading page…'
                  : frame
                    ? 'Connected'
                    : 'Connecting…'}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setExpanded(false);
              setNavigating(false);
              onEnd();
            }}
            loading={stopping}
            className="text-destructive"
          >
            <Square size={13} aria-hidden="true" />
            End session
          </Button>
        </div>
        {frame ? (
          <RemoteView
            image={frame.image}
            viewport={frame.viewport}
            zoom={zoom}
            send={send}
            disabled={stopping || retrying || navigating}
            onEscape={() => {
              if (expanded) setExpanded(false);
              else address.current?.focus();
            }}
          />
        ) : (
          <div className="flex min-h-48 items-center justify-center text-sm text-muted-foreground">
            {retrying ? 'Waiting for Chromium to respond…' : 'Connecting to Chromium…'}
          </div>
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Click the page to type or paste. Esc releases focus.{' '}
        {zoom ? 'Pan to see the full page.' : 'Swipe to scroll.'}
      </p>
    </section>
  );
}
