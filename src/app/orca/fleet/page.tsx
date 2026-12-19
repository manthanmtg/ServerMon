'use client';

import { useEffect, useState, useRef } from 'react';
import ProShell from '@/components/layout/ProShell';
import { Button } from '@/components/ui/button';
import { workspaceHost } from '@/lib/orca/address';

export default function Page() {
  const [server, setServer] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const timer = setTimeout(
      () => setServer(new URLSearchParams(window.location.search).get('server') ?? ''),
      0
    );
    return () => {
      clearTimeout(timer);
      request.current?.abort();
    };
  }, []);
  const domain = server && workspaceHost(server);
  async function approve() {
    setError('');
    setBusy(true);
    try {
      const controller = new AbortController();
      request.current = controller;
      for (let attempt = 0; attempt <= 12; attempt++) {
        const res = await fetch('/api/fleet/routes', {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'publishOrca', server, confirmed: true }),
        });
        const body = await res.json();
        if (res.status === 409 && body.waiting && attempt < 12) {
          setWaiting(true);
          await new Promise((resolve) => setTimeout(resolve, 5000));
          continue;
        }
        if (!res.ok || body.domain !== domain) {
          setError(body.error || 'Unable to publish the workspace address.');
          return;
        }
        setDone(true);
        return;
      }
    } catch {
      setError('Could not confirm publication. Check Fleet and retry.');
    } finally {
      setBusy(false);
      setWaiting(false);
    }
  }
  return (
    <ProShell title="Fleet" subtitle="Orca workspace">
      <section className="mx-auto max-w-xl space-y-4 rounded-xl border bg-card p-6">
        <h2 className="text-xl font-semibold">
          {done ? 'Workspace address published' : 'Publish Orca in Fleet'}
        </h2>
        {server === undefined ? (
          <p>Checking request…</p>
        ) : !domain ? (
          <p>Open the approval link from Orca on your node.</p>
        ) : (
          <>
            <p className="break-all font-mono text-sm">https://{domain}</p>
            {done ? (
              <p role="status">
                Return to the Orca tab. ServerMon will verify the connection and let you pair this
                browser.
              </p>
            ) : (
              <>
                <p className="break-all text-sm">Requested for {server}</p>
                <p className="text-sm text-muted-foreground">
                  Fleet will check DNS, publish the authenticated gateway on port 8919, request a
                  certificate and apply the node proxy and Nginx configuration now. The Orca runtime
                  stays private.
                </p>
                {error && (
                  <p className="text-sm text-destructive" role="alert">
                    {error}
                  </p>
                )}
                <Button disabled={busy} onClick={approve}>
                  {waiting
                    ? 'Waiting for your node…'
                    : busy
                      ? 'Publishing…'
                      : error
                        ? 'Retry publication'
                        : 'Publish Orca'}
                </Button>
              </>
            )}
          </>
        )}
      </section>
    </ProShell>
  );
}
