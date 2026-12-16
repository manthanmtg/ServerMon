'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Download, Globe, Monitor, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BrowserError, request } from './browser-api';
import { BrowserSession } from './BrowserSession';

export default function BrowserPage() {
  const [id, setId] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef('');
  const generation = useRef(0);

  const reset = useCallback((message = '') => {
    generation.current++;
    active.current = '';
    setId('');
    setMissing(false);
    setInstalling(false);
    setBusy(false);
    setAddress('');
    setError(message);
  }, []);

  useEffect(() => {
    function release() {
      const current = active.current;
      generation.current++;
      active.current = '';
      if (current)
        void request({ action: 'stop', id: current }).catch(() => {
          /* Host expires unreachable sessions. */
        });
    }
    function leave() {
      release();
      reset();
    }
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      release();
    };
  }, [reset]);

  async function start(install = false) {
    if (busy || active.current) return;
    const token = ++generation.current;
    setBusy(true);
    setError('');
    try {
      if (install) {
        setInstalling(true);
        await request({ action: 'install' });
        if (token !== generation.current) return;
        setInstalling(false);
      }
      setMissing(false);
      const result = await request({ action: 'start', compact: window.innerWidth < 640 });
      if (!result.id) throw new Error('Browser session did not return an ID.');
      if (token !== generation.current) {
        await request({ action: 'stop', id: result.id });
        return;
      }
      active.current = result.id;
      setId(result.id);
    } catch (err) {
      if (token !== generation.current) return;
      if (err instanceof BrowserError && err.code === 'CHROMIUM_MISSING') setMissing(true);
      else setError(err instanceof Error ? err.message : 'Could not start Chromium.');
    } finally {
      if (token === generation.current) {
        setBusy(false);
        setInstalling(false);
      }
    }
  }

  async function stop() {
    if (busy || !id) return;
    setBusy(true);
    setError('');
    try {
      await request({ action: 'stop', id });
      if (active.current === id) reset();
    } catch (err) {
      if (active.current !== id) return;
      if (err instanceof BrowserError && err.ended) reset(err.message);
      else {
        setBusy(false);
        setError('Could not confirm that Chromium closed. Try ending the session again.');
      }
    }
  }

  return (
    <div className="@container min-w-0 space-y-3">
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 pl-3 text-sm text-destructive"
        >
          <span className="wrap-anywhere">{error}</span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Dismiss error"
            onClick={() => setError('')}
          >
            <X size={16} />
          </Button>
        </div>
      )}
      {id ? (
        <BrowserSession
          key={id}
          id={id}
          initialAddress={address.trim()}
          stopping={busy}
          onEnd={stop}
          onExpired={reset}
        />
      ) : (
        <div className="grid min-h-[60dvh] place-items-center">
          <section className="w-full max-w-2xl text-center">
            <Monitor className="mx-auto mb-4 size-9 text-primary" strokeWidth={1.6} />
            <h2 className="text-2xl font-semibold tracking-tight">Server browser</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Open a site in Chromium using this server’s network.
            </p>
            <form
              className="mt-6 flex flex-col gap-2 @min-[32rem]:flex-row"
              onSubmit={(event) => {
                event.preventDefault();
                void start();
              }}
            >
              <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-card px-3 focus-within:ring-2 focus-within:ring-primary">
                <Globe size={17} className="shrink-0 text-muted-foreground" />
                <input
                  aria-label="Starting address"
                  inputMode="url"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Enter a web address (optional)"
                  maxLength={2048}
                  disabled={busy}
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  className="h-12 w-full min-w-0 bg-transparent outline-none sm:text-sm"
                />
              </label>
              <Button
                type="submit"
                disabled={installing}
                loading={busy && !installing}
                className="h-12"
              >
                {busy && !installing ? 'Starting…' : missing ? 'Retry launch' : 'Start browser'}
                {!busy && <ArrowRight size={16} />}
              </Button>
            </form>
            {missing ? (
              <div className="mt-4 rounded-xl border border-border bg-card p-4 text-left text-sm">
                <h3 role="status" className="font-semibold">
                  {installing ? 'Installing Chromium…' : 'Chromium is missing on this server'}
                </h3>
                <p className="mt-1 text-muted-foreground">
                  Playwright will download Chromium and FFmpeg to this server and retry your
                  session. This may take a few minutes.
                </p>
                <Button
                  type="button"
                  className="my-3"
                  loading={installing}
                  disabled={busy}
                  onClick={() => void start(true)}
                >
                  {!installing && <Download size={16} />}
                  {installing ? 'Installing…' : 'Install Chromium'}
                </Button>
                <p className="text-xs leading-5 text-muted-foreground">
                  Already installed? Set <code className="break-all">SERVERMON_CHROMIUM_PATH</code>{' '}
                  to the executable on the server and restart ServerMon.
                </p>
              </div>
            ) : (
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                Leave the address blank to open a new tab. Closing this page ends the temporary
                session.
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
