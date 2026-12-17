'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Database, RefreshCcw } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface Status {
  enabled: boolean;
  generation: string | null;
  connected: boolean;
  available: boolean;
  phase: string;
  expires?: number;
  bind?: string;
  interfaces: string[];
  localBackup?: boolean;
  endpointCount: number;
}
const detail: Record<string, string> = {
  disabled: 'Run private databases on this machine and manage them from the hub.',
  ready: 'The encrypted tunnel is connected. New databases start on loopback.',
  agent: 'Update the Fleet agent to support database hosting and wait for its next heartbeat.',
  upgrade: 'Update ServerMon on this machine and check the local Fleet bridge.',
  manual: 'This machine already uses a manually configured database tunnel.',
  offline: 'Waiting for a paired, online machine outside maintenance.',
  pending: 'Waiting for the next Fleet heartbeat.',
  preparing: 'Checking Docker and OpenSSL, setting up storage and generating keys.',
  issuing: 'Verifying the machine identity and issuing its certificate.',
  connecting:
    'Waiting for a secure connection. Check that the HTTPS proxy allows WebSocket upgrades.',
  https: 'Pair this machine using the HTTPS address of the hub.',
  unsupported: 'Automatic setup requires the Linux systemd installation with a root Fleet agent.',
  conflict:
    'Existing database configuration conflicts with automatic setup. No credentials were replaced.',
  packages:
    'Could not install prerequisites. Check the OS package repositories or provide Docker and OpenSSL.',
  docker: 'The Docker daemon or docker group is unavailable. Check Docker on this machine.',
  storage: 'Check directory permissions, backup mounts and at least 512 MiB of free space.',
  restart: 'ServerMon could not restart. Check service health before retrying.',
  identity:
    'The pairing or machine identity changed. Verify this machine before disabling and enrolling again.',
  failed: 'Setup could not complete. Check the ServerMon service and agent permissions.',
};
export function DatabaseHostingPanel({ nodeId }: { nodeId: string }) {
  const [data, setData] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [bind, setBind] = useState('');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false);
  const sequence = useRef(0);
  const api = '/api/fleet/nodes/' + nodeId + '/servermon/database-hosting';
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    try {
      const response = await fetch(api, { cache: 'no-store' });
      if (!response.ok) throw new Error();
      const value = await response.json();
      if (sequence.current === id && value.phase) {
        setData(value);
        setFailed(false);
      }
    } catch {
      if (sequence.current === id) setFailed(true);
    }
  }, [api]);
  useEffect(() => {
    if (busy) return;
    void refresh();
    const interval = setInterval(
      () => void refresh(),
      data?.enabled && !data.connected ? 5000 : 20000
    );
    return () => {
      clearInterval(interval);
    };
  }, [refresh, busy, data?.enabled, data?.connected]);
  async function change(action: 'enable' | 'retry' | 'disable' | 'gateway') {
    if (!data || busy) return;
    if (
      action === 'disable' &&
      !window.confirm(
        'Disconnect this machine and revoke all ' +
          data.endpointCount +
          ' hub endpoints? Running databases and stored data will remain on the machine.'
      )
    )
      return;
    if (
      (action === 'enable' || action === 'retry') &&
      !window.confirm(
        'Allow the Fleet agent to install missing packages, start Docker, grant ServerMon Docker access and restart ServerMon on this machine? Docker access gives the service control of this host.'
      )
    )
      return;
    sequence.current++;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          generation: data.generation,
          bind: action === 'gateway' ? bind : undefined,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not change hosting.');
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change hosting.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Database aria-hidden className="size-4" />
          Database hosting
        </CardTitle>
        <div className="flex items-center gap-2">
          {data && <Badge variant={data.connected ? 'default' : 'secondary'}>{data.phase}</Badge>}
          <Button
            size="sm"
            variant="ghost"
            aria-label="Refresh database hosting"
            disabled={busy}
            onClick={() => void refresh()}
          >
            <RefreshCcw className="size-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {failed && (
          <p role="alert">Hosting status unavailable. Check admin access and connectivity.</p>
        )}
        {error && (
          <p className="text-destructive" role="alert">
            {error}
          </p>
        )}
        {data && (
          <>
            <p aria-live="polite" className="text-muted-foreground">
              {detail[data.phase]}
            </p>
            {!data.enabled && data.available && (
              <p>
                Setup may restart ServerMon. Backups use local storage unless a backup mount is
                configured.
              </p>
            )}
            {data.localBackup && (
              <p className="text-warning">
                Backups are on this machine. Arrange independent off-host recovery before production
                use.
              </p>
            )}
            {data.expires && (
              <p>
                Tunnel certificate expires {new Date(data.expires).toLocaleDateString()} · Automatic
                renewal
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              {data.connected && (
                <Link className="underline" href={'/databases?nodeId=' + nodeId}>
                  Manage databases
                </Link>
              )}
              {!data.enabled && data.phase !== 'manual' && (
                <Button
                  disabled={busy || !data.available || failed}
                  onClick={() => void change('enable')}
                >
                  Enable database hosting
                </Button>
              )}
              {data.enabled &&
                !data.connected &&
                data.available &&
                !['pending', 'preparing', 'issuing', 'identity'].includes(data.phase) && (
                  <Button variant="outline" disabled={busy} onClick={() => void change('retry')}>
                    Retry setup
                  </Button>
                )}
              {data.enabled && (
                <Button disabled={busy} variant="outline" onClick={() => void change('disable')}>
                  Disable hosting
                </Button>
              )}
            </div>
            {data.enabled && data.connected && (
              <div className="space-y-2 border-t pt-3">
                {data.bind ? (
                  <p>
                    Hub interface · {data.bind} · {data.endpointCount} configured endpoints
                  </p>
                ) : (
                  <>
                    <p>Optional public access</p>
                    <p className="text-muted-foreground">
                      Choose the hub interface for all managed database endpoints. Ports stay closed
                      until you publish a database with allowed client addresses.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Hub interface"
                        className="h-10 max-w-full rounded-md border bg-background px-2"
                        value={bind}
                        disabled={busy}
                        onChange={(e) => setBind(e.target.value)}
                      >
                        <option value="">Choose hub address</option>
                        {data.interfaces.map((ip) => (
                          <option key={ip} value={ip}>
                            {ip}
                          </option>
                        ))}
                      </select>
                      <Button
                        variant="outline"
                        disabled={!bind || busy}
                        onClick={() => void change('gateway')}
                      >
                        Configure gateway
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
