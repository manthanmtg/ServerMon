import { DatabaseNetwork } from './DatabaseNetwork';
import { EndpointConnections } from './EndpointConnections';
import { useEffect, useState, type Ref } from 'react';
import { Button } from '@/components/ui/button';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { ManagedDatabaseDTO } from '../types';
import type { BackupSummary } from '@/lib/databases/backup';
const field = 'min-h-11 rounded-md border border-border bg-background px-3 w-full';
const row = 'grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3';
const date = (value?: string) => (value ? new Date(value).toLocaleString() : '—');
const bytes = (value?: number) =>
  value === undefined ? '—' : (value / 1048576).toFixed(1) + ' MiB';
const DETAILS_TIMEOUT_MS = 10_000;

interface DatabaseDetailsResponse {
  ca?: string | null;
  backups?: BackupSummary[] | null;
  error?: string;
}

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
  machine,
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
  machine: string;
  gateway: boolean;
  canTransfer: boolean;
  busy: boolean;
  run: (id: string, body: Record<string, unknown>) => Promise<void>;
}) {
  const shouldLoadDetails = Boolean(db.revision || db.managedBy?.name);
  const detailsKey = `${target}\0${db.id}`;
  const [details, setDetails] = useState<{
    key: string;
    backups: BackupSummary[];
    ca: string;
    error: string;
  } | null>(null);
  const activeDetails = shouldLoadDetails && details?.key === detailsKey ? details : null;
  const backups = activeDetails?.backups ?? [];
  const ca = activeDetails?.ca ?? '';
  const error = activeDetails?.error ?? '';
  useEffect(() => {
    if (!shouldLoadDetails) return;
    let live = true;
    const controller = new AbortController();
    const url = `/api/modules/databases/${encodeURIComponent(db.id)}?nodeId=${encodeURIComponent(target)}`;
    resilientFetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      timeout: DETAILS_TIMEOUT_MS,
    })
      .then(async (res) => {
        const data = await safeJson<DatabaseDetailsResponse>(res);
        if (!live || controller.signal.aborted) return;
        if (!res.ok || !data || typeof data !== 'object') {
          throw new Error(typeof data?.error === 'string' ? data.error : 'Invalid response');
        }
        setDetails({
          key: detailsKey,
          ca: typeof data.ca === 'string' ? data.ca : '',
          backups: Array.isArray(data.backups) ? data.backups : [],
          error: data.backups === null ? 'Backup storage unavailable' : '',
        });
      })
      .catch((err: unknown) => {
        if (!live || controller.signal.aborted || isAbortError(err)) return;
        setDetails({
          key: detailsKey,
          ca: '',
          backups: [],
          error: 'Could not load recovery and certificate details',
        });
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [
    shouldLoadDetails,
    detailsKey,
    target,
    db.id,
    db.revision,
    db.managedBy?.name,
    db.lastBackupAt,
    db.operation?.updatedAt,
  ]);
  const op = (action: string, values: Record<string, unknown> = {}) =>
    run(db.id, { ...values, action });
  const status = db.observed;
  const running = db.status === 'running' && !db.restoring;
  const endpoint = db.endpoint;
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
        <EndpointConnections database={db} ca={ca} />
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
          <DatabaseNetwork
            database={db}
            target={target}
            machine={machine}
            gateway={gateway}
            ca={ca}
            previousEndpoint={previousEndpoint}
            rememberEndpoint={rememberEndpoint}
            op={op}
          />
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
