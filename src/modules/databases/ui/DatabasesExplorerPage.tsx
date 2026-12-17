'use client';

import { useState } from 'react';
import { ArrowLeft, ExternalLink, Square } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

export default function DatabasesExplorerPage({ databaseId }: { databaseId: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  async function update(start: boolean) {
    setLoading(true);
    setError('');
    setStatus('');
    // Open on the user's gesture. The placeholder contains no credentials and
    // loses its opener before navigating to the isolated site.
    const tab = start ? window.open('about:blank', '_blank') : null;
    try {
      if (start && !tab)
        throw new Error('Allow pop-ups for ServerMon to open the isolated Explorer tab.');
      if (tab) tab.opener = null;
      const response = await fetch('/api/modules/databases/' + databaseId + '/explore', {
        method: start ? 'POST' : 'DELETE',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Explorer unavailable');
      if (tab) {
        const url = new URL(data.grant.url);
        if (url.protocol !== 'https:' || url.hostname === window.location.hostname)
          throw new Error('Explorer requires a separate HTTPS hostname.');
        const form = tab.document.createElement('form');
        form.method = 'POST';
        form.action = url.href;
        const input = tab.document.createElement('input');
        input.type = 'hidden';
        input.name = 'ticket';
        input.value = data.grant.ticket;
        form.append(input);
        tab.document.body.append(form);
        form.submit();
        setStatus('Explorer opened in a separate tab. Stop it here when finished.');
      } else setStatus('Explorer stopped.');
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : 'Explorer unavailable');
    } finally {
      setLoading(false);
    }
  }
  return (
    <section className="mx-auto flex max-w-2xl flex-col items-start gap-5 py-8">
      <Button variant="outline" onClick={() => router.push('/databases')}>
        <ArrowLeft /> Databases
      </Button>
      <h2 className="text-xl font-semibold">Database Explorer</h2>
      <a
        className="font-medium text-primary underline"
        href={`/databases/explore/${databaseId}?nodeId=hub`}
      >
        Browse read-only without a separate site
      </a>
      <p>
        Open a new tab on a separate HTTPS site. It uses the database application account and can
        change data. Access expires after 30 minutes.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button disabled={loading} onClick={() => update(true)}>
          <ExternalLink /> Open Explorer
        </Button>
        <Button variant="outline" disabled={loading} onClick={() => update(false)}>
          <Square /> Stop Explorer
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <p role="status">{loading ? 'Contacting the database host…' : status}</p>
      <details className="text-sm text-muted-foreground">
        <summary className="cursor-pointer">HTTPS setup for administrators</summary>
        <p className="mt-2">
          Set <code>SERVERMON_DATABASE_APP_ORIGIN</code> to the ServerMon HTTPS origin and{' '}
          <code>SERVERMON_DATABASE_EXPLORER_ORIGIN</code> to a dedicated wildcard such as
          https://*.tools.example.net on a different site. Configure wildcard DNS, TLS and reverse
          proxy rules as described in docs/database-explorer.md. Restart ServerMon.
        </p>
      </details>
    </section>
  );
}
