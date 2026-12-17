import { ChevronDown, Globe2, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { ManagedDatabaseDTO } from '../types';
import { DatabaseCommand, EndpointConnections, PrivateCA } from './EndpointConnections';
import { PublishEndpointForm } from './PublishEndpointForm';

type Endpoint = NonNullable<ManagedDatabaseDTO['endpoint']>;

export function DatabaseNetwork({
  database: db,
  target,
  machine,
  ca,
  gateway,
  previousEndpoint,
  rememberEndpoint,
  op,
}: {
  database: ManagedDatabaseDTO;
  target: string;
  machine: string;
  ca: string;
  gateway: boolean;
  previousEndpoint?: Endpoint;
  rememberEndpoint: (endpoint: Endpoint) => void;
  op: (action: string, values?: Record<string, unknown>) => Promise<void>;
}) {
  const { endpoint, certificateHost, lastBackupAt } = db;
  const host = certificateHost === '127.0.0.1' ? undefined : certificateHost;
  const running = db.status === 'running' && !db.restoring;
  const expires = db.observed?.expiresAt;
  const summary =
    'flex min-h-14 cursor-pointer list-none items-center gap-3 py-3 [&::-webkit-details-marker]:hidden';
  const chevron =
    'ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180';
  return (
    <div className="divide-y divide-border">
      <section aria-label="Public endpoint" className="min-w-0 space-y-4 pb-5">
        <div className="flex flex-wrap items-center gap-2">
          <Globe2 aria-hidden className="size-4 text-primary" />
          <h4 className="font-semibold">Public endpoint</h4>
          <Badge
            variant={
              !endpoint ? 'secondary' : endpoint.status === 'listening' ? 'success' : 'warning'
            }
            className="capitalize"
          >
            {endpoint?.status ?? 'Not published'}
          </Badge>
          {(endpoint || host) && (
            <code className="min-w-0 basis-full wrap-anywhere text-xs text-muted-foreground sm:ml-auto sm:basis-auto">
              {endpoint ? endpoint.host + ':' + endpoint.port : host}
            </code>
          )}
        </div>
        {endpoint ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="space-y-1">
                <p
                  className={
                    endpoint.firewall === 'missing' || endpoint.firewall === 'unavailable'
                      ? 'text-warning'
                      : 'font-medium'
                  }
                >
                  {endpoint.firewall === 'managed'
                    ? 'Hub firewall · UFW rules active'
                    : endpoint.firewall === 'missing'
                      ? 'Hub firewall · UFW rules missing'
                      : endpoint.firewall === 'unavailable'
                        ? 'Hub firewall · Cannot verify UFW'
                        : 'Hub firewall · Manually managed'}
                </p>
                <p className="text-xs text-muted-foreground">
                  {endpoint.lastExternalConnectionAt
                    ? 'Last external TCP connection ' +
                      new Date(endpoint.lastExternalConnectionAt).toLocaleString()
                    : 'No external TCP connection seen since the listener started. Check hub and cloud firewalls if connections time out.'}
                </p>
              </div>
              {endpoint.status === 'listening' && endpoint.firewall !== 'managed' && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const clients = endpoint.allowAll
                      ? 'all IP addresses'
                      : endpoint.cidrs.join(', ');
                    if (
                      window.confirm(
                        'Allow TCP port ' +
                          endpoint.port +
                          ' on the hub for ' +
                          clients +
                          '? ServerMon will remove its UFW rules when you disable this endpoint.'
                      )
                    )
                      void op('open-firewall', {
                        port: endpoint.port,
                        cidrs: endpoint.cidrs,
                        allowAll: endpoint.allowAll,
                      });
                  }}
                >
                  {endpoint.firewall ? 'Repair UFW rules' : 'Open in UFW'}
                </Button>
              )}
            </div>
            <EndpointConnections
              database={db}
              ca={ca}
              configure={(srv) => void op('configure-srv', { srv })}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="min-w-0 wrap-anywhere text-xs text-muted-foreground">
                {endpoint.connections} {endpoint.connections === 1 ? 'connection' : 'connections'}
                {!endpoint.allowAll && ' · Allowed networks ' + endpoint.cidrs.join(', ')}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (
                    !window.confirm(
                      `Disable ${endpoint.host}:${endpoint.port}? This disconnects clients. You must publish again after maintenance.`
                    )
                  )
                    return;
                  rememberEndpoint(endpoint);
                  void op('revoke');
                }}
              >
                Disable endpoint
              </Button>
            </div>
          </>
        ) : running && gateway && host && lastBackupAt ? (
          <PublishEndpointForm
            key={host}
            database={db}
            target={target}
            host={host}
            saved={previousEndpoint?.host === host ? previousEndpoint : undefined}
            onPublish={(values) => op('publish', values)}
          />
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {!running && <li>Start the database and wait for a successful health check.</li>}
            {!gateway && <li>Configure the database gateway on the hub.</li>}
            {!host && <li>Add the endpoint DNS name under Private TLS certificate below.</li>}
            {!lastBackupAt && <li>Open Recovery and select Back up now before publishing.</li>}
          </ul>
        )}
      </section>
      <details className="group">
        <summary className={summary}>
          <LockKeyhole aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-medium">Private connection</span>
            <span className="wrap-anywhere text-xs text-muted-foreground">
              {machine} · 127.0.0.1:{db.port}
            </span>
          </span>
          <ChevronDown aria-hidden className={chevron} />
        </summary>
        <div className="space-y-3 pb-4">
          <p className="text-sm text-muted-foreground">
            Run this command on {machine} to connect to{' '}
            <strong className="wrap-anywhere font-medium text-foreground">{db.databaseName}</strong>
            . Save <code>ca.crt</code> in the directory where you run it. Enter the database
            password when prompted.
          </p>
          <PrivateCA ca={ca} />
          <DatabaseCommand database={db} />
        </div>
      </details>
      <details className="group" key={host ?? 'local'} open={!host && running && !endpoint}>
        <summary className={summary}>
          <ShieldCheck aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-medium">Private TLS certificate</span>
            {expires && (
              <span className="text-xs text-muted-foreground">
                Expires {new Date(expires).toLocaleDateString(undefined, { dateStyle: 'medium' })}
              </span>
            )}
          </span>
          <ChevronDown aria-hidden className={chevron} />
        </summary>
        {running && !endpoint ? (
          <form
            className="space-y-3 pb-3"
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get('host')).trim();
              if (window.confirm('Back up and restart this database with a new TLS certificate?'))
                void op('renew', { host: name || undefined });
            }}
          >
            <p className="text-xs text-muted-foreground">
              Renewal backs up and restarts the database on {machine}. Existing connections will
              close.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-0 flex-auto font-medium">
                Certificate DNS name
                <input
                  className="mt-1 block min-h-11 w-full rounded-lg border border-input bg-background px-3 font-normal"
                  name="host"
                  defaultValue={host ?? ''}
                  placeholder="orders.example.com"
                />
              </label>
              <Button className="h-11" variant="outline" type="submit">
                Renew TLS and restart
              </Button>
            </div>
          </form>
        ) : (
          <p className="pb-3 text-muted-foreground">
            {endpoint
              ? 'Disable the public endpoint before renewing the private certificate.'
              : 'Start the database to renew its private certificate.'}
          </p>
        )}
      </details>
    </div>
  );
}
