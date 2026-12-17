import { Button } from '@/components/ui/button';
import { endpointConnections, type SrvMode } from '../connections';
import type { ManagedDatabaseDTO } from '../types';

export function DiscoverySelect({
  configured,
  required = false,
}: {
  configured?: SrvMode;
  required?: boolean;
}) {
  return (
    <label className="block">
      DNS service discovery
      <select
        className="block min-h-11 w-full rounded-md border border-border bg-background px-3"
        name="srv"
        defaultValue={configured ?? (required ? 'manual' : '')}
      >
        {!required && <option value="">Direct connection only</option>}
        {(!required || configured !== 'cloudflare') && (
          <option value="manual">Manual SRV record</option>
        )}
        <option value="cloudflare">Managed SRV · Cloudflare</option>
      </select>
    </label>
  );
}

export function EndpointConnections({
  database,
  configure,
}: {
  database: ManagedDatabaseDTO;
  configure?: (mode: SrvMode) => void;
}) {
  const endpoint = database.endpoint;
  if (!endpoint || database.templateId === 'mysql') return null;
  const { record, service, directUri, srvUri } = endpointConnections(database, endpoint);
  const { srv } = endpoint;
  return (
    <div className="min-w-0 space-y-3 rounded-lg border border-border p-3 text-sm">
      <label className="block font-medium">
        {srvUri ? 'MongoDB SRV connection' : 'Direct connection'}
        <input
          readOnly
          onFocus={(e) => e.target.select()}
          value={srvUri ?? directUri}
          className="mt-1 block h-10 w-full rounded-md bg-muted px-2 font-mono text-xs"
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Supply your password separately. Save the database CA as ca.crt in the client’s working
        directory.
      </p>
      {service && (
        <>
          <a
            className="underline"
            download="pg_service.conf"
            href={'data:text/plain;charset=utf-8,' + encodeURIComponent(service.contents)}
          >
            Download pg_service.conf
          </a>
          <code className="block break-all rounded-md bg-muted p-2">{service.command}</code>
          <p className="text-xs text-muted-foreground">
            psql uses this service file for custom ports. Download it again if the endpoint changes.
            Standard PostgreSQL clients do not read SRV records automatically.
          </p>
        </>
      )}
      {srv && record && (
        <div className="space-y-1">
          <p role="status" className="font-medium">
            SRV · {srv.mode === 'manual' ? 'Manual' : 'Cloudflare'} · {srv.state}
          </p>
          <code className="block break-all rounded-md bg-muted p-2">{record.text}</code>
          {srv.mode === 'manual' && (
            <p>Create this record in your DNS zone. Remove it there if you disable the endpoint.</p>
          )}
          {srv.state === 'conflict' && (
            <p className="text-warning">
              Check the target, port, priority and weight. Keep a single SRV answer and remove
              conflicting seed TXT options.
            </p>
          )}
          {srv.state === 'pending' && (
            <p>Waiting for DNS propagation. ServerMon checks automatically.</p>
          )}
          {srv.state === 'unavailable' && <p>DNS verification failed. Check DNS and retry.</p>}
        </div>
      )}
      {configure && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const value = new FormData(e.currentTarget).get('srv');
            if (value === 'manual' || value === 'cloudflare') configure(value);
          }}
        >
          <DiscoverySelect required key={srv?.mode} configured={srv?.mode} />
          <Button variant="outline" type="submit" disabled={endpoint.status !== 'listening'}>
            {srv ? 'Recheck SRV' : 'Enable SRV'}
          </Button>
        </form>
      )}
    </div>
  );
}
