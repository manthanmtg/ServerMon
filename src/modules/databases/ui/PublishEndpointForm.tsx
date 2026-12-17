import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { ManagedDatabaseDTO } from '../types';
import { DatabasePortInput } from './DatabasePortInput';
import { DiscoverySelect } from './EndpointConnections';
import { useDatabasePort } from './useDatabasePort';

const field = 'min-h-11 rounded-md border border-border bg-background px-3 w-full';

export function PublishEndpointForm({
  database,
  target,
  host,
  saved,
  onPublish,
}: {
  database: Pick<ManagedDatabaseDTO, 'id' | 'templateId'>;
  target: string;
  host: string;
  saved?: ManagedDatabaseDTO['endpoint'];
  onPublish: (values: Record<string, unknown>) => Promise<void>;
}) {
  const id = useId();
  const [value, setValue] = useState(saved ? String(saved.port) : '');
  const port = useDatabasePort(target, value, true, setValue, database.id);
  const validPort = port.state === 'automatic' || port.state === 'available';
  // Restoring an old listener always requires a fresh opt-in for unrestricted access.
  const [allowAll, setAllowAll] = useState(false);
  const [cidrs, setCidrs] = useState(saved?.cidrs.join(', ') ?? '');
  const [tlsMode, setTlsMode] = useState(saved ? (saved.tlsMode ?? 'private') : 'letsencrypt');
  return (
    <form
      className="grid items-start gap-4 sm:grid-cols-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!validPort || (!allowAll && !cidrs.trim())) return;
        if (
          allowAll &&
          !window.confirm(
            'Allow login attempts to ' +
              host +
              ' from any IP address that can reach the hub? TLS and database credentials are still required.'
          )
        )
          return;
        const srv = new FormData(event.currentTarget).get('srv');
        await onPublish({
          tlsMode,
          host,
          ...(value ? { port: Number(value) } : {}),
          ...(srv ? { srv } : {}),
          ...(allowAll
            ? { allowAll: true, cidrs: [] }
            : { cidrs: cidrs.split(',').map((s) => s.trim()) }),
        });
        if (value) port.retry();
      }}
    >
      <label className="block space-y-1">
        Endpoint certificate
        <select
          className={field}
          name="tlsMode"
          value={tlsMode}
          onChange={(e) => setTlsMode(e.target.value as typeof tlsMode)}
        >
          <option value="letsencrypt">Let’s Encrypt · automatic</option>
          <option value="private">Private CA · download required</option>
        </select>
        {tlsMode === 'letsencrypt' && (
          <span className="block text-xs text-muted-foreground">
            Requires public DNS, Certbot with Nginx and inbound HTTP on port 80 at the hub.
          </span>
        )}
      </label>
      <div className="min-w-0 space-y-1">
        <label htmlFor={id} className="block">
          Hub TCP port
        </label>
        <DatabasePortInput
          id={id}
          gateway
          port={port}
          value={value}
          onChange={setValue}
          hostLabel="the hub"
        />
      </div>
      <div className="min-w-0 space-y-1">
        <label className="block space-y-1">
          Allowed client CIDRs
          <input
            className={field}
            required={!allowAll}
            disabled={allowAll}
            value={allowAll ? '' : cidrs}
            onChange={(e) => setCidrs(e.target.value)}
            placeholder={allowAll ? 'All IP addresses' : '203.0.113.20/32'}
          />
        </label>
        <label className="flex min-h-11 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={allowAll}
            onChange={(e) => setAllowAll(e.target.checked)}
          />
          Allow all clients
        </label>
        {allowAll && (
          <p role="alert" className="text-sm text-warning">
            Anyone who can reach this port can attempt to sign in. TLS and database credentials are
            still required.
          </p>
        )}
      </div>
      {database.templateId !== 'mysql' && <DiscoverySelect configured={saved?.srv?.mode} />}
      {saved && (
        <p className="text-sm sm:col-span-2">
          Check the previous port and DNS settings. Confirm which clients should have access before
          republishing.
        </p>
      )}
      <Button
        type="submit"
        className="sm:col-span-2 sm:justify-self-end"
        disabled={!validPort || (!allowAll && !cidrs.trim())}
      >
        Publish through hub
      </Button>
    </form>
  );
}
