import { Button } from '@/components/ui/button';
import { Fragment, useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, Download, Terminal } from 'lucide-react';
import { endpointCommand, endpointConnections, type SrvMode } from '../connections';
import type { ManagedDatabaseDTO } from '../types';

function CopyValue({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState<'copied' | 'error'>();
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(undefined), 2500);
    return () => clearTimeout(timer);
  }, [result]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={'Copy ' + label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setResult('copied');
          } catch {
            setResult('error');
          }
        }}
      >
        {result === 'copied' ? (
          <Check aria-hidden className="size-4 text-success" />
        ) : (
          <Copy aria-hidden className="size-4" />
        )}
        <span aria-live="polite">{result === 'copied' ? 'Copied' : 'Copy'}</span>
      </Button>
      {result === 'error' && (
        <span role="alert" className="text-xs text-destructive">
          Select the text and copy it manually.
        </span>
      )}
    </div>
  );
}

export function PrivateCA({ ca }: { ca: string }) {
  return ca ? (
    <a
      className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
      download="ca.crt"
      href={'data:application/x-pem-file;charset=utf-8,' + encodeURIComponent(ca)}
    >
      <Download aria-hidden className="size-4" />
      Download private CA certificate
    </a>
  ) : (
    <p className="text-xs text-muted-foreground">Private CA certificate unavailable.</p>
  );
}

const clients = {
  mongo: 'MongoDB shell (mongosh)',
  postgres: 'PostgreSQL shell (psql)',
  mysql: 'MySQL client (mysql)',
};
export function DatabaseCommand({
  database,
  endpoint,
}: {
  database: ManagedDatabaseDTO;
  endpoint?: ManagedDatabaseDTO['endpoint'];
}) {
  const { connection, templateId, port } = database;
  const command = endpoint
    ? endpointCommand(connection.cli, templateId, endpoint.tlsMode === 'letsencrypt')
        .replace("'127.0.0.1'", "'" + endpoint.host + "'")
        .replace('--port ' + port, '--port ' + endpoint.port)
    : connection.cli;
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-sm font-medium">
          <Terminal aria-hidden className="size-4 text-muted-foreground" />
          {clients[templateId]}
        </span>
        <CopyValue
          key={command}
          value={command}
          label={endpoint ? 'public command' : 'private command'}
        />
      </div>
      <code className="block select-all rounded-lg bg-muted p-3 font-mono text-xs leading-5 wrap-anywhere">
        {command.split(' ').map((word, index) => (
          <Fragment key={index}>
            {index > 0 && ' '}
            <span className="inline-block max-w-full align-top">{word}</span>
          </Fragment>
        ))}
      </code>
    </div>
  );
}

export function DiscoverySelect({
  configured,
  required = false,
}: {
  configured?: SrvMode;
  required?: boolean;
}) {
  return (
    <label className="block min-w-0 font-medium">
      {required ? 'SRV record' : 'DNS service discovery'}
      <select
        className="mt-1.5 block min-h-11 w-full rounded-lg border border-input bg-background px-3 font-normal"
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
  ca,
  configure,
}: {
  database: ManagedDatabaseDTO;
  ca: string;
  configure?: (mode: SrvMode) => void;
}) {
  const endpoint = database.endpoint;
  if (!endpoint) return null;
  const trusted = endpoint.tlsMode === 'letsencrypt';
  const { record, service, directUri, srvUri } = endpointConnections(database, endpoint);
  const { srv } = endpoint;
  const uri = srvUri ?? directUri;
  return (
    <div className="min-w-0 space-y-3 rounded-lg border border-border p-3 text-sm">
      {endpoint.allowAll && (
        <p className="font-medium text-warning">All clients can attempt to sign in.</p>
      )}
      {trusted && (
        <p className="font-medium">
          Let’s Encrypt ·{' '}
          {endpoint.tlsExpiresAt
            ? 'expires ' + new Date(endpoint.tlsExpiresAt).toLocaleDateString()
            : 'awaiting certificate'}
        </p>
      )}
      {endpoint.renewalFailed && (
        <p role="alert" className="text-warning">
          Certificate refresh failed. Check Certbot, Nginx and DNS on the hub. ServerMon will retry.
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 font-medium">
          {srvUri ? 'MongoDB SRV connection' : 'Direct connection'}
          <input
            readOnly
            onFocus={(e) => e.target.select()}
            value={uri}
            className="mt-1.5 block h-11 w-full rounded-lg border border-border bg-muted/50 px-3 font-mono text-xs"
          />
        </label>
        <div className="flex min-h-11 items-center">
          <CopyValue key={uri} value={uri} label="public connection string" />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Supply your password separately.{' '}
        {!trusted
          ? 'Save the private database CA as ca.crt in the client’s working directory.'
          : database.templateId === 'mysql'
            ? 'Use your system CA bundle. Adjust the Linux bundle path for your client.'
            : database.templateId === 'postgres'
              ? 'Use libpq 16 or newer for system trust. Public TLS uses two verified connections and cannot support required SCRAM channel binding.'
              : 'Use your client’s trusted system certificates.'}
      </p>
      {!trusted && <PrivateCA ca={ca} />}
      <details className="group border-t border-border pt-3">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
          Connect from a terminal
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          />
        </summary>
        <p className="my-2 text-xs text-muted-foreground">
          Run on a client that can reach the hub. Enter the database password when prompted.
        </p>
        <DatabaseCommand database={database} endpoint={endpoint} />
        {service && (
          <div className="mt-4 space-y-2">
            <h5 className="font-medium">PostgreSQL service file</h5>
            <a
              className="underline"
              download="pg_service.conf"
              href={'data:text/plain;charset=utf-8,' + encodeURIComponent(service.contents)}
            >
              Download pg_service.conf
            </a>
            <code className="block break-all rounded-md bg-muted p-2">{service.command}</code>
            <p className="text-xs text-muted-foreground">
              psql uses this service file for custom ports. Download it again if the endpoint
              changes. Standard PostgreSQL clients do not read SRV records automatically.
            </p>
          </div>
        )}
      </details>
      {(srv || (configure && database.templateId !== 'mysql')) && (
        <details className="group border-t border-border pt-3" open={!!srv}>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
            DNS service discovery
            <ChevronDown
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="mt-3 space-y-3">
            {srv && record && (
              <div className="space-y-1">
                <p role="status" className="font-medium">
                  SRV · {srv.mode === 'manual' ? 'Manual' : 'Cloudflare'} · {srv.state}
                </p>
                <code className="block break-all rounded-md bg-muted p-2">{record.text}</code>
                {srv.mode === 'manual' && (
                  <p>
                    Create this record in your DNS zone. Remove it there if you disable the
                    endpoint.
                  </p>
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
                {srv.state === 'unavailable' && (
                  <p>DNS verification failed. Check DNS and retry.</p>
                )}
              </div>
            )}
            {configure && database.templateId !== 'mysql' && (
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
        </details>
      )}
    </div>
  );
}
