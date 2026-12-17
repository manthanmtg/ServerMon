import type { ManagedDatabaseDTO, DatabaseTemplateId } from './types';

export type SrvMode = 'manual' | 'cloudflare';
export type SrvEngine = Extract<DatabaseTemplateId, 'mongo' | 'postgres'>;
export type SrvStatus = {
  mode: SrvMode;
  state: 'pending' | 'verified' | 'conflict' | 'unavailable';
  checkedAt?: string;
};

// A child SRV record below a wildcard-only target would shadow its A/AAAA
// lookup. Use a sibling seed name and keep TLS bound to the original target.
export function srvRecord(engine: SrvEngine, host: string, port: number) {
  const seed = 'srv-' + host;
  const name = (engine === 'mongo' ? '_mongodb' : '_postgresql') + '._tcp.' + seed;
  return {
    name,
    seed,
    priority: 0,
    weight: 0,
    port,
    target: host,
    text: name + '. 60 IN SRV 0 0 ' + port + ' ' + host + '.',
  };
}

type ConnectionInput = Pick<ManagedDatabaseDTO, 'templateId' | 'username' | 'databaseName'>;
export function endpointConnections(
  db: ConnectionInput,
  endpoint: NonNullable<ManagedDatabaseDTO['endpoint']>
) {
  const { host, port, srv } = endpoint;
  const engine = db.templateId;
  const record = engine !== 'mysql' && srv ? srvRecord(engine, host, port) : undefined;
  const native = engine === 'postgres' ? 5432 : engine === 'mongo' ? 27017 : 3306;
  const user = encodeURIComponent(db.username);
  const name = encodeURIComponent(db.databaseName);
  const address = host + (port === native ? '' : ':' + port);
  const scheme = engine === 'postgres' ? 'postgresql' : engine === 'mongo' ? 'mongodb' : 'mysql';
  const params =
    engine === 'postgres'
      ? 'sslmode=verify-full&sslrootcert=ca.crt'
      : engine === 'mongo'
        ? 'authSource=admin&tls=true&tlsCAFile=ca.crt'
        : 'ssl-mode=VERIFY_IDENTITY&ssl-ca=ca.crt';
  const directUri = scheme + '://' + user + '@' + address + '/' + name + '?' + params;
  const srvUri =
    engine === 'mongo' && record && srv?.state === 'verified' && endpoint.status === 'listening'
      ? 'mongodb+srv://' + user + '@' + record.seed + '/' + name + '?' + params
      : undefined;
  const service = engine === 'postgres' ? postgresProfile(db, endpoint) : undefined;
  return { directUri, record, srvUri, service };
}

export function postgresProfile(
  db: Pick<ConnectionInput, 'username' | 'databaseName'>,
  { host, port }: { host: string; port: number }
) {
  return {
    name: 'servermon',
    contents: [
      '[servermon]',
      'host=' + host,
      'port=' + port,
      'dbname=' + db.databaseName,
      'user=' + db.username,
      'sslmode=verify-full',
      'sslrootcert=ca.crt',
      '',
    ].join('\n'),
    command: 'PGSERVICEFILE=./pg_service.conf psql "service=servermon" -W',
  };
}
