import { endpointCommand } from '../connections';
import { DiscoverySelect, EndpointConnections } from './EndpointConnections';
import { useEffect, useState, type Ref } from 'react';
import { Button } from '@/components/ui/button';
import type { ManagedDatabaseDTO } from '../types';
import type { BackupSummary } from '@/lib/databases/backup';
const field = 'min-h-11 rounded-md border border-border bg-background px-3 w-full';
const row = 'grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3';
const date = (value?: string) => (value ? new Date(value).toLocaleString() : '—');
const bytes = (value?: number) =>
  value === undefined ? '—' : (value / 1048576).toFixed(1) + ' MiB';

const sections = ['Health', 'Network & TLS', 'Users', 'Recovery', 'Lifecycle'] as const;
export type DatabaseSection = (typeof sections)[number];

export function DatabaseControls({
  section,
  setSection,
  networkRef,
  previousEndpoint,
  rememberEndpoint,
  database: db,
  target,
  gateway,
  canTransfer,
  busy,
  run,
}: {
  section: DatabaseSection;
  setSection: (section: DatabaseSection) => void;
  networkRef: Ref<HTMLButtonElement>;
  previousEndpoint: ManagedDatabaseDTO['endpoint'];
  rememberEndpoint: (endpoint: NonNullable<ManagedDatabaseDTO['endpoint']>) => void;
  database: ManagedDatabaseDTO;
  target: string;
  gateway: boolean;
  canTransfer: boolean;
  busy: boolean;
  run: (id: string, body: Record<string, unknown>) => Promise<void>;
}) {
  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [ca, setCa] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!db.revision && !db.managedBy?.name) return;
    let live = true;
    fetch('/api/modules/databases/' + db.id + '?nodeId=' + target, { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json();
        if (!live) return;
        if (!res.ok) throw new Error(data.error);
        setCa(data.ca ?? '');
        setBackups(data.backups ?? []);
        setError(data.backups === null ? 'Backup storage unavailable' : '');
      })
      .catch(() => {
        if (live) setError('Could not load recovery and certificate details');
      });
    return () => {
      live = false;
    };
  }, [target, db.id, db.revision, db.managedBy?.name, db.lastBackupAt, db.operation?.updatedAt]);
  const op = (action: string, values: Record<string, unknown> = {}) =>
    run(db.id, { ...values, action });
  const status = db.observed;
  const running = db.status === 'running' && !db.restoring;
  const host = db.certificateHost;
  const endpoint = db.endpoint;
  const saved = previousEndpoint?.host === host ? previousEndpoint : undefined;
  const canPublish = gateway && !!host && host !== '127.0.0.1' && running && !!db.lastBackupAt;
  const overview = [
    ['Last probe', date(status?.checkedAt)],
    ['TLS expiry', date(status?.expiresAt)],
    ['Observed socket', status?.binding],
    ['Login probe', status?.latencyMs !== undefined ? status.latencyMs + ' ms' : '—'],
    ['Sessions', status?.connections],
    ['Database size', bytes(status?.sizeBytes)],
    ['CPU', status?.cpu],
    ['Memory', status?.memory],
    ['Disk available', bytes(status?.diskFreeBytes)],
    ['Restarts', status?.restarts],
    ['Replication', status?.replication],
    ['Last backup', date(db.lastBackupAt)],
    ...(status?.slowQueries !== undefined ? [['Slow queries', status.slowQueries]] : []),
    ...(status?.lagSeconds !== undefined ? [['Replica lag', status.lagSeconds + ' s']] : []),
  ];
  const health = (
    <>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {overview.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="break-words font-medium">{v ?? '—'}</dd>
          </div>
        ))}
      </dl>
      {status?.error && <p className="text-warning">{status.error}</p>}
      {status?.diskFreeBytes !== undefined && status.diskFreeBytes < 512 * 1024 * 1024 && (
        <p role="alert" className="text-warning">
          Less than 512 MiB free on the database volume. Expand storage before redeploying.
        </p>
      )}
      {status?.expiresAt &&
        Date.parse(status.expiresAt) - Date.parse(status.checkedAt) < 30 * 86400000 && (
          <p role="alert" className="text-warning">
            TLS certificate expires within 30 days. Check renewal progress and CA validity.
          </p>
        )}
      {!!db.backupHours &&
        (!db.lastBackupAt ||
          Date.parse(status?.checkedAt ?? '') - Date.parse(db.lastBackupAt) >
            db.backupHours * 3600000) && (
          <p className="text-warning">Backup due. Check storage and recent activity.</p>
        )}
    </>
  );
  if (db.managedBy)
    return (
      <section
        aria-label="Database health and backups"
        className="space-y-4 rounded-lg border border-border p-4 text-sm"
      >
        {health}
        {db.endpoint && db.endpoint.tlsMode !== 'letsencrypt' && ca && (
          <a
            className="underline"
            download="ca.crt"
            href={'data:application/x-pem-file;charset=utf-8,' + encodeURIComponent(ca)}
          >
            Download private CA certificate
          </a>
        )}
        <EndpointConnections database={db} />
        <div>
          <h4 className="font-medium">
            Encrypted backups · {db.backupHours ? 'Every ' + db.backupHours + ' hours' : 'Manual'}
          </h4>
          {error ? (
            <p role="alert">{error}</p>
          ) : (
            <ul className="max-h-40 overflow-auto">
              {backups.map((b) => (
                <li key={b.id}>
                  {date(b.completedAt)} · {bytes(b.bytes)}{' '}
                  {b.restoredAt && '· tested ' + date(b.restoredAt)}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    );
  return (
    <section className="space-y-4 rounded-lg border border-border p-4 text-sm">
      <div className="flex flex-wrap gap-2">
        {sections.map((label) => (
          <Button
            key={label}
            ref={label === 'Network & TLS' ? networkRef : undefined}
            type="button"
            variant={section === label ? 'secondary' : 'ghost'}
            aria-pressed={section === label}
            onClick={() => setSection(label)}
          >
            {label}
          </Button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy || db.restoring} className="min-w-0 space-y-4">
        {section === 'Health' && (
          <>
            {health}
            <Button
              variant="outline"
              disabled={!db.containerId || !!db.retiredAt}
              onClick={() => op('check')}
            >
              Check now
            </Button>
          </>
        )}
        {section === 'Network & TLS' && (
          <>
            <p className="[overflow-wrap:anywhere]">
              Private TLS · {host} · expires {date(status?.expiresAt)}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {ca && (
                <a
                  className="underline"
                  download="ca.crt"
                  href={'data:application/x-pem-file;charset=utf-8,' + encodeURIComponent(ca)}
                >
                  Download private CA certificate
                </a>
              )}
            </div>
            {running && !endpoint && (
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = String(new FormData(e.currentTarget).get('host')).trim();
                  if (
                    window.confirm('Back up and restart this database with a new TLS certificate?')
                  )
                    void op('renew', { host: name || undefined });
                }}
              >
                <label>
                  Certificate DNS name
                  <input
                    className={field}
                    name="host"
                    defaultValue={host === '127.0.0.1' ? '' : host}
                    placeholder="orders.example.com"
                  />
                </label>
                <Button variant="outline" type="submit">
                  Renew TLS and restart
                </Button>
              </form>
            )}
            <code className="block [overflow-wrap:anywhere] rounded-lg bg-muted p-3">
              {endpoint
                ? endpointCommand(
                    db.connection.cli,
                    db.templateId,
                    endpoint.tlsMode === 'letsencrypt'
                  )
                    .replace("'127.0.0.1'", "'" + endpoint.host + "'")
                    .replace('--port ' + db.port, '--port ' + endpoint.port)
                : db.connection.cli}
            </code>
            <EndpointConnections
              database={db}
              configure={(srv) => void op('configure-srv', { srv })}
            />
            {endpoint ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="[overflow-wrap:anywhere]">
                  {endpoint.host}:{endpoint.port} · {endpoint.status} · {endpoint.connections}{' '}
                  connections · {endpoint.cidrs.join(', ')}
                </span>
                <Button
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
            ) : canPublish ? (
              <form
                className={row}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void op('publish', {
                    tlsMode: f.get('tlsMode'),
                    host,
                    ...(f.get('port') ? { port: Number(f.get('port')) } : {}),
                    ...(f.get('srv') ? { srv: f.get('srv') } : {}),
                    cidrs: String(f.get('cidrs'))
                      .split(',')
                      .map((s) => s.trim()),
                  });
                }}
              >
                <label>
                  Endpoint certificate
                  <select
                    className={field}
                    name="tlsMode"
                    defaultValue={saved ? (saved.tlsMode ?? 'private') : 'letsencrypt'}
                  >
                    <option value="letsencrypt">Let’s Encrypt · automatic</option>
                    <option value="private">Private CA · download required</option>
                  </select>
                </label>
                <label>
                  Hub TCP port
                  <input
                    className={field}
                    placeholder="Automatic"
                    name="port"
                    defaultValue={saved?.port}
                    type="number"
                    min={1024}
                    max={65535}
                  />
                </label>
                <label>
                  Allowed client CIDRs
                  <input
                    className={field}
                    required
                    name="cidrs"
                    defaultValue={saved?.cidrs.join(', ')}
                    placeholder="203.0.113.20/32"
                  />
                </label>
                {db.templateId !== 'mysql' && <DiscoverySelect configured={saved?.srv?.mode} />}
                {saved && (
                  <p className="text-sm sm:col-span-2 lg:col-span-3">
                    Previous endpoint settings were filled in for this page. Verify the port,
                    allowed clients and DNS before publishing again.
                  </p>
                )}
                <p className="text-xs text-muted-foreground sm:col-span-2">
                  Let’s Encrypt needs public DNS, Certbot with Nginx and inbound HTTP on port 80 at
                  the hub. Leave the TCP port blank for automatic allocation.
                </p>
                <Button type="submit">Publish through hub</Button>
              </form>
            ) : (
              <p className="text-muted-foreground">
                Publishing requires a configured gateway, a DNS name in the certificate, a
                successful backup and a healthy instance.
              </p>
            )}
          </>
        )}
        {section === 'Users' && (
          <>
            <p>
              Application user · {db.username}. Read-only account · servermon_reader{' '}
              {db.reader ? 'enabled' : 'disabled'}.
            </p>
            <form
              className={row}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void op(String(f.get('account')), { password: f.get('password') });
                e.currentTarget.reset();
              }}
            >
              <label>
                User
                <select className={field} name="account">
                  <option value="rotate">{db.username}</option>
                  <option value="reader">servermon_reader</option>
                </select>
              </label>
              <label>
                New password
                <input
                  type="password"
                  className={field}
                  name="password"
                  autoComplete="new-password"
                  required
                  minLength={12}
                  maxLength={255}
                />
              </label>
              <Button type="submit" disabled={!running}>
                Set password
              </Button>
            </form>
            {db.reader && (
              <Button variant="outline" disabled={!running} onClick={() => op('dropReader')}>
                Remove reader
              </Button>
            )}
          </>
        )}
        {section === 'Recovery' && (
          <>
            <p>
              Encrypted logical backups · latest {date(db.lastBackupAt)}. Restore creates a separate
              private database.
            </p>
            <form
              className={row}
              onSubmit={(e) => {
                e.preventDefault();
                void op('configure', {
                  backupHours: Number(new FormData(e.currentTarget).get('hours')),
                });
              }}
            >
              <label>
                Interval in hours (0 disables)
                <input
                  name="hours"
                  className={field}
                  type="number"
                  min="0"
                  max="168"
                  defaultValue={db.backupHours ?? 0}
                  required
                />
              </label>
              <Button variant="outline" type="submit" disabled={!!db.retiredAt}>
                Save schedule
              </Button>
              <Button type="button" onClick={() => op('backup')} disabled={!running}>
                Back up now
              </Button>
            </form>
            {!!backups.length && (
              <form
                className={row}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void op('restore', {
                    backupId: f.get('backupId'),
                    dataRoot: String(f.get('dataRoot') ?? '').trim() || undefined,
                    name: f.get('name'),
                    ...(f.get('port') ? { port: Number(f.get('port')) } : {}),
                    ...(f.get('srv') ? { srv: f.get('srv') } : {}),
                    password: f.get('password'),
                  });
                  e.currentTarget.reset();
                }}
              >
                <label className="sm:col-span-2">
                  Recovery point
                  <select name="backupId" className={field}>
                    {backups.map((b) => (
                      <option value={b.id} key={b.id}>
                        {date(b.completedAt)} · {bytes(b.bytes)}{' '}
                        {b.restoredAt ? '· tested ' + date(b.restoredAt) : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  New instance
                  <input className={field} name="name" required />
                </label>
                <label>
                  New host port
                  <input className={field} name="port" type="number" min="1" max="65535" required />
                </label>
                <label>
                  New password
                  <input
                    className={field}
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={12}
                  />
                </label>
                <label className="sm:col-span-2">
                  Data directory for restored copy
                  <input
                    className={field}
                    name="dataRoot"
                    placeholder="Host default"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <Button type="submit">Restore copy</Button>
              </form>
            )}
          </>
        )}
        {section === 'Lifecycle' && (
          <>
            <p>
              {db.cpus} CPUs · {db.memoryMb} MiB limit · revision {db.revision}
            </p>
            {endpoint && (
              <p>
                Disable the public endpoint in Network &amp; TLS before changing lifecycle settings.
              </p>
            )}
            {canTransfer && running && (
              <Button
                variant="outline"
                disabled={!!endpoint}
                onClick={() => {
                  if (
                    window.confirm(
                      'Back up this instance and hand lifecycle control to the paired hub? It will leave local inventory.'
                    )
                  )
                    void op('transfer');
                }}
              >
                Transfer to paired hub
              </Button>
            )}
            {db.retiredAt ? (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void op('purge', { confirm: new FormData(e.currentTarget).get('confirm') });
                }}
              >
                {db.lastDeployedAt && (
                  <p>
                    ServerMon verifies the newest backup before deletion. If needed, the database
                    host tests a restore in a temporary, isolated container. Encrypted backups are
                    retained.
                  </p>
                )}
                <label>
                  To permanently erase the instance and its data, enter {db.name}
                  <input className={field} required name="confirm" />
                </label>
                <Button type="submit" variant="destructive">
                  Purge data permanently
                </Button>
              </form>
            ) : (
              <>
                <p>Retirement stops the instance and retains its files for recovery.</p>
                <Button
                  variant="outline"
                  disabled={!!endpoint}
                  onClick={() => {
                    if (window.confirm('Retire ' + db.name + ' and retain data?'))
                      void op('retire');
                  }}
                >
                  Retire database
                </Button>
              </>
            )}
          </>
        )}
      </fieldset>
    </section>
  );
}
