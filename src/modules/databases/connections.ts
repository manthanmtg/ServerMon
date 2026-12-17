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
export const systemCaFile = '/etc/ssl/certs/ca-certificates.crt';
export function tlsParams(engine: DatabaseTemplateId, trusted: boolean) {
  if (engine === 'mongo') return trusted ? 'tls=true' : 'tls=true&tlsCAFile=ca.crt';
  if (engine === 'postgres')
    return trusted
      ? 'sslmode=verify-full&sslrootcert=system&channel_binding=disable'
      : 'sslmode=verify-full&sslrootcert=ca.crt';
  return (
    'ssl-mode=VERIFY_IDENTITY&ssl-ca=' + (trusted ? encodeURIComponent(systemCaFile) : 'ca.crt')
  );
}

export function endpointCommand(cli: string, engine: DatabaseTemplateId, trusted: boolean) {
  if (!trusted) return cli;
  if (engine === 'mongo') return cli.replace(' --tlsCAFile ca.crt', '');
  if (engine === 'postgres')
    return cli.replace('PGSSLROOTCERT=ca.crt', 'PGSSLROOTCERT=system PGCHANNELBINDING=disable');
  return cli.replace('--ssl-ca=ca.crt', '--ssl-ca="${SSL_CERT_FILE:-' + systemCaFile + '}"');
}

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
    (engine === 'mongo' ? 'authSource=admin&' : '') +
    tlsParams(engine, endpoint.tlsMode === 'letsencrypt');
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
  { host, port, tlsMode }: { host: string; port: number; tlsMode?: 'letsencrypt' | 'private' }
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
      ...(tlsMode === 'letsencrypt'
        ? ['sslrootcert=system', 'channel_binding=disable']
        : ['sslrootcert=ca.crt']),
      '',
    ].join('\n'),
    command: 'PGSERVICEFILE=./pg_service.conf psql "service=servermon" -W',
  };
}
