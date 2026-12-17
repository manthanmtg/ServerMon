import { execFile } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseTemplateId, DatabaseSslMode } from '@/modules/databases/types';
import { getDatabaseTemplate, isReservedDatabase, isReservedUsername } from './templates';
import { caPath, prepareTls, verifyListener } from './engineTls';
export { caPath, readCa, tlsStatus } from './engineTls';

export interface EngineInput {
  templateId: DatabaseTemplateId;
  username: string;
  password: string;
  adminPassword: string;
  databaseName: string;
  dataPath: string;
  containerName: string;
  containerId?: string;
  port?: number;
  host: string;
  sslMode: DatabaseSslMode;
  version: string;
  image: string;
  fresh: boolean;
  renewCertificate?: boolean;
}

export const MONGO_ADMIN = 'servermon_admin';
const reader = 'servermon_reader';
const runDir = '/run/servermon';
export const ENGINE_CA_PATH = runDir + '/ca.crt';
const bootstrap = '/docker-entrypoint-initdb.d';
const engines = {
  postgres: {
    owner: 'postgres',
    process: 'postgres',
    marker: 'PG_VERSION',
    passwordFile: 'POSTGRES_PASSWORD_FILE',
  },
  mysql: {
    owner: 'mysql',
    process: 'mysqld',
    marker: 'mysql',
    passwordFile: 'MYSQL_ROOT_PASSWORD_FILE',
  },
  mongo: {
    owner: 'mongodb',
    process: 'mongod',
    marker: 'WiredTiger',
    passwordFile: 'MONGO_INITDB_ROOT_PASSWORD_FILE',
  },
};

function validatePassword(password: string) {
  if (!password || /[\r\n\0]/.test(password)) throw new Error('Invalid database password');
}

function validate(input: EngineInput) {
  const identifier = /^[a-z_][a-z_0-9]{0,62}$/i;
  if (
    !identifier.test(input.databaseName) ||
    !identifier.test(input.username) ||
    isReservedDatabase(input.databaseName) ||
    isReservedUsername(input.username) ||
    (input.templateId === 'mysql' && input.username.length > 32) ||
    !/^[a-z0-9][a-z0-9.-]*$/i.test(input.containerName) ||
    (input.containerId && !/^[a-f0-9]{12,64}$/i.test(input.containerId))
  )
    throw new Error('Invalid database identity');
  validatePassword(input.password);
}

function sql(password: string) {
  validatePassword(password);
  return "'" + password.replaceAll("'", "''") + "'";
}

function mysqlGrantDb(name: string) {
  // Underscores are wildcards in database-level MySQL grants.
  return '`' + name.replaceAll('_', '\\_') + '`';
}

function initScript({ templateId, username, password, databaseName }: EngineInput) {
  switch (templateId) {
    case 'postgres':
      return `SET log_min_error_statement = panic;
        SET standard_conforming_strings = on;
        CREATE ROLE "${username}" LOGIN PASSWORD ${sql(password)};
        ALTER DATABASE "${databaseName}" OWNER TO "${username}";
        REVOKE ALL ON DATABASE "${databaseName}" FROM PUBLIC;
        REVOKE CREATE ON SCHEMA public FROM PUBLIC;`;
    case 'mysql':
      return `SET SESSION sql_mode='NO_BACKSLASH_ESCAPES';
        CREATE USER '${username}'@'%' IDENTIFIED BY ${sql(password)};
        GRANT ALL ON ${mysqlGrantDb(databaseName)}.* TO '${username}'@'%';`;
    case 'mongo':
      return `db.getSiblingDB('admin').createUser(${JSON.stringify({ user: username, pwd: password, roles: [{ role: 'readWrite', db: databaseName }] })});`;
  }
}

function source(input: EngineInput) {
  return path.join(path.dirname(input.dataPath), 'bootstrap');
}

function engineArgs(input: EngineInput) {
  const tls = input.sslMode !== 'disable';
  const strict = input.sslMode === 'require';
  switch (input.templateId) {
    case 'postgres':
      return [
        'postgres',
        '-c',
        'password_encryption=scram-sha-256',
        '-c',
        'hba_file=' + runDir + '/pg_hba.conf',
        ...(tls
          ? [
              '-c',
              'ssl=on',
              '-c',
              'ssl_min_protocol_version=TLSv1.2',
              '-c',
              'ssl_cert_file=' + runDir + '/server.crt',
              '-c',
              'ssl_key_file=' + runDir + '/server.key',
            ]
          : ['-c', 'ssl=off']),
      ];
    case 'mysql':
      return [
        'mysqld',
        '--mysqlx=OFF',
        '--require-secure-transport=' + (strict ? 'ON' : 'OFF'),
        ...(tls
          ? [
              '--ssl-ca=' + ENGINE_CA_PATH,
              '--ssl-cert=' + runDir + '/server.crt',
              '--ssl-key=' + runDir + '/server.key',
            ]
          : []),
      ];
    case 'mongo':
      return [
        'mongod',
        '--auth',
        '--bind_ip_all',
        ...(tls
          ? [
              '--tlsMode',
              strict ? 'requireTLS' : 'preferTLS',
              '--tlsCertificateKeyFile',
              runDir + '/server.pem',
              '--tlsCAFile',
              ENGINE_CA_PATH,
              '--tlsAllowConnectionsWithoutCertificates',
            ]
          : []),
      ];
  }
}

function hba(input: EngineInput) {
  const rules = ['local all postgres peer', 'local all all scram-sha-256'];
  for (const subnet of ['0.0.0.0/0', '::/0']) {
    const strict = input.sslMode === 'require';
    rules.push('host all postgres ' + subnet + ' reject');
    if (strict) rules.push('hostnossl all all ' + subnet + ' reject');
    rules.push(
      (strict ? 'hostssl' : 'host') +
        ' "' +
        input.databaseName +
        '" all ' +
        subnet +
        ' scram-sha-256'
    );
  }
  return rules.join('\n') + '\n';
}

export async function prepareEngine(input: EngineInput) {
  validate(input);
  if (input.fresh) {
    if ((await readdir(input.dataPath)).length)
      throw new Error('Refusing to initialize non-empty database storage');
    if (!/^[a-z0-9_+=/-]{16,256}$/i.test(input.adminPassword))
      throw new Error('Invalid bootstrap secret');
  }
  const template = getDatabaseTemplate(input.templateId);
  const { owner, marker, passwordFile } = engines[input.templateId];
  const root = source(input);
  if (!path.isAbsolute(root) || /[:,\r\n]/.test(root))
    throw new Error('Invalid database storage path');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const beforeImage = [
    '--entrypoint',
    '/bin/bash',
    '--tmpfs',
    runDir + ':rw,nosuid,noexec,nodev,size=1m,mode=0755',
    '--tmpfs',
    bootstrap + ':rw,nosuid,noexec,nodev,size=1m,mode=0755',
    '-v',
    root + ':/run/bootstrap:ro',
  ];
  const start = ['set -eu', 'umask 077'];
  const tls = input.sslMode !== 'disable' ? await prepareTls(input) : undefined;
  if (tls) {
    const certs = tls.directory;
    beforeImage.push(
      '-v',
      certs + ':/run/certificates:ro',
      '-v',
      caPath(input) + ':' + ENGINE_CA_PATH + ':ro'
    );
    start.push('cp /run/certificates/server.{key,crt} ' + runDir + '/');
    if (input.templateId === 'mongo')
      start.push('cat ' + runDir + '/server.{crt,key} > ' + runDir + '/server.pem');
  }
  if (input.templateId === 'postgres') {
    await writeFile(path.join(root, 'pg_hba.conf'), hba(input), { mode: 0o600 });
    start.push('cp /run/bootstrap/pg_hba.conf ' + runDir + '/');
    beforeImage.push(
      '-e',
      'POSTGRES_DB=' + input.databaseName,
      '-e',
      'POSTGRES_INITDB_ARGS=--auth-local=peer --auth-host=scram-sha-256'
    );
  } else if (input.templateId === 'mysql') {
    beforeImage.push(
      '-e',
      'MYSQL_ROOT_HOST=localhost',
      '-e',
      'MYSQL_DATABASE=' + input.databaseName
    );
  }
  const init = 'init.' + (input.templateId === 'mongo' ? 'js' : 'sql');
  const markerPath = template.dataMountPath + '/' + marker;
  if (input.fresh) {
    await writeFile(path.join(root, 'admin'), input.adminPassword, { mode: 0o600 });
    await writeFile(path.join(root, init), initScript(input), { mode: 0o600 });
    start.push(
      'if [ ! -e ' + markerPath + ' ]; then',
      'cp /run/bootstrap/admin ' + runDir + '/admin',
      'export ' + passwordFile + '=' + runDir + '/admin',
      ...(input.templateId === 'mongo' ? ['export MONGO_INITDB_ROOT_USERNAME=' + MONGO_ADMIN] : []),
      'cp /run/bootstrap/' + init + ' ' + bootstrap + '/' + init,
      'chown ' + owner + ' ' + bootstrap + '/' + init,
      'fi'
    );
  } else {
    start.push(
      'test -e ' + markerPath + ' || { echo "Missing database storage marker" >&2; exit 1; }'
    );
  }
  // Official images drop privileges after parsing flags. Copy private keys to tmpfs
  // with native ownership without making the host key world-readable.
  start.push(
    'for f in ' +
      runDir +
      '/*; do if [ -f "$f" ] && [ "$f" != "' +
      ENGINE_CA_PATH +
      '" ]; then chmod 600 "$f"; chown ' +
      owner +
      ' "$f"; fi; done',
    'exec docker-entrypoint.sh "$@"'
  );
  return {
    rollbackTls: async () => {
      await tls?.rollback();
    },
    beforeImage,
    afterImage: ['-ec', start.join('\n'), 'servermon', ...engineArgs(input)],
  };
}

function execute(input: EngineInput, command: string[], stdin: string, user = 'root') {
  const args = [
    'exec',
    '-i',
    '-u',
    user,
    input.containerId || input.containerName,
    'bash',
    '-ec',
    'test "$(cat /proc/1/comm)" = ' + engines[input.templateId].process + '; exec "$@"',
    'servermon',
    ...command,
  ];
  return new Promise<string>((resolve, reject) => {
    const failed = () =>
      reject(new Error('Database query failed. Check engine readiness, credentials and TLS.'));
    const child = execFile(
      'docker',
      args,
      { timeout: 15000, maxBuffer: 1024 * 128 },
      (error, stdout) => {
        if (error) failed();
        else resolve(stdout.trim());
      }
    );
    child.stdin?.on('error', failed);
    child.stdin?.end(stdin);
  });
}

type Statement = Record<DatabaseTemplateId, string>;

// Passwords and statements travel over stdin. Never pass them to the Docker
// daemon as command arguments or propagate raw database client diagnostics.
function query(
  input: EngineInput,
  statements: Statement,
  admin = false,
  replacement?: string | null
) {
  validate(input);
  const tls = input.sslMode !== 'disable';
  const user = input.username;
  const statement = statements[input.templateId];
  if (input.templateId === 'postgres') {
    const pg = ['psql', '-X', '-qAt', '-w', '-v', 'ON_ERROR_STOP=1', '-d', input.databaseName];
    if (admin)
      return execute(
        input,
        pg,
        'SET log_min_error_statement = panic; SET standard_conforming_strings=on; SET search_path=pg_catalog;\n' +
          statement +
          '\n',
        'postgres'
      );
    return execute(
      input,
      [
        'bash',
        '-ec',
        'IFS= read -r PGPASSWORD; export PGPASSWORD; exec "$@"',
        'client',
        'env',
        'PGSSLMODE=' + (tls ? 'verify-full' : 'disable'),
        'PGSSLROOTCERT=' + ENGINE_CA_PATH,
        ...pg,
        '-U',
        user,
        '-h',
        input.containerName,
      ],
      input.password + '\n' + statement + '\n'
    );
  }
  const password = admin ? input.adminPassword : input.password;
  validatePassword(password);
  if (input.templateId === 'mysql') {
    const options = admin
      ? ['--protocol=SOCKET', '--user=root']
      : [
          '--protocol=TCP',
          '--host=' + input.containerName,
          '--user=' + user,
          ...(tls
            ? ['--ssl-mode=VERIFY_IDENTITY', '--ssl-ca=' + ENGINE_CA_PATH]
            : ['--ssl-mode=DISABLED']),
        ];
    const escaped = password.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    return execute(
      input,
      [
        'bash',
        '-ec',
        'IFS= read -r pwd; exec mysql --defaults-extra-file=<(echo "[client]"; echo "$pwd") "$@"',
        'client',
        ...options,
        '--batch',
        '--skip-column-names',
        '--binary-mode',
        '--database=' + input.databaseName,
      ],
      'password="' +
        escaped +
        "\"\nSET SESSION sql_mode='NO_BACKSLASH_ESCAPES';\n" +
        statement +
        '\n'
    );
  }
  const script = `const [username,password,replacement] = JSON.parse(require('fs').readFileSync(0,'utf8'));
    if (!db.auth(username,password).ok) quit(1);
    const app = db.getSiblingDB('${input.databaseName}');
    ${statement}`;
  return execute(
    input,
    [
      'mongosh',
      '--quiet',
      '--norc',
      '--host',
      input.containerName,
      ...(tls ? ['--tls', '--tlsCAFile', ENGINE_CA_PATH] : []),
      'admin',
      '--eval',
      script,
    ],
    JSON.stringify([admin ? MONGO_ADMIN : user, password, replacement])
  );
}

// Internal fixed statements only. The preview always uses the application login.
export function queryApplication(input: EngineInput, statement: string, parameter?: string) {
  return query(
    input,
    { postgres: statement, mysql: statement, mongo: statement },
    false,
    parameter
  );
}

export async function probeEngine(input: EngineInput) {
  const ok = await query(input, {
    postgres:
      input.sslMode === 'disable'
        ? 'SELECT 1;'
        : 'SELECT 1 FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl;',
    mysql: input.sslMode === 'disable' ? 'SELECT 1;' : "SHOW SESSION STATUS LIKE 'Ssl_cipher';",
    mongo: 'if (!app.runCommand({listCollections:1,nameOnly:true}).ok) quit(1); print(1);',
  });
  if (
    input.templateId === 'mysql' && input.sslMode !== 'disable'
      ? !/^Ssl_cipher\s+\S+$/.test(ok)
      : ok !== '1'
  )
    throw new Error('Database authentication or transport check failed');
  await verifyListener(input);
  if ((await readdir(source(input))).includes('admin')) {
    await execute(
      input,
      ['rm', '-f', runDir + '/admin', bootstrap + '/init.sql', bootstrap + '/init.js'],
      ''
    );
    await Promise.all(
      ['admin', 'init.sql', 'init.js'].map((name) =>
        rm(path.join(source(input), name), { force: true })
      )
    );
  }
}

export async function rotatePassword(input: EngineInput, newPassword: string) {
  const literal = sql(newPassword);
  await query(
    input,
    {
      postgres: `ALTER ROLE "${input.username}" PASSWORD ${literal};`,
      mysql: `ALTER USER '${input.username}'@'%' IDENTIFIED BY ${literal};`,
      mongo: `db.changeUserPassword('${input.username}', replacement);`,
    },
    true,
    newPassword
  );
}

export interface EngineMetrics {
  connections: number;
  sizeBytes: number;
  slowQueries?: number;
  replication: 'standalone' | 'primary' | 'replica' | 'degraded';
  lagSeconds?: number;
  failover: false;
  pointInTimeRecovery: false;
}

export async function engineMetrics(input: EngineInput): Promise<EngineMetrics> {
  const output = await query(
    input,
    {
      postgres: `SELECT count(*), pg_database_size(current_database()), NULL,
        CASE WHEN pg_is_in_recovery() THEN
          CASE WHEN EXISTS(SELECT FROM pg_stat_wal_receiver WHERE status='streaming') THEN 'replica' ELSE 'degraded' END
        WHEN EXISTS(SELECT FROM pg_stat_replication WHERE state<>'streaming') THEN 'degraded'
        WHEN EXISTS(SELECT FROM pg_stat_replication) THEN 'primary'
        ELSE 'standalone' END,
        CASE WHEN pg_is_in_recovery() THEN
          CASE WHEN pg_last_wal_receive_lsn()=pg_last_wal_replay_lsn() THEN 0
            ELSE EXTRACT(EPOCH FROM now()-pg_last_xact_replay_timestamp()) END
        ELSE (SELECT MAX(EXTRACT(EPOCH FROM replay_lag)) FROM pg_stat_replication) END
        FROM pg_stat_activity WHERE datname=current_database();`,
      mysql: `SELECT VARIABLE_VALUE, (SELECT COALESCE(SUM(DATA_LENGTH+INDEX_LENGTH),0) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()),
        (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME='Slow_queries'),
        IF(EXISTS(SELECT 1 FROM performance_schema.threads WHERE PROCESSLIST_COMMAND LIKE 'Binlog Dump%'),'primary','standalone')
        FROM performance_schema.global_status WHERE VARIABLE_NAME='Threads_connected';
        SHOW REPLICA STATUS;`,
      mongo: `const hello=db.hello();
        let status='standalone',lag='';
        if(hello.setName) {
          const members=db.adminCommand({replSetGetStatus:1}).members;
          const primary=members.find(m=>m.stateStr==='PRIMARY');
          const others=members.filter(m=>m.stateStr==='SECONDARY' && (hello.isWritablePrimary || m.self));
          status=!primary || members.some(m=>!m.health) ? 'degraded' : hello.isWritablePrimary?'primary':'replica';
          if(primary && others.length) lag=Math.max(0,...others.map(m=>(primary.optimeDate-m.optimeDate)/1000));
        }
        print([db.serverStatus().connections.current,app.stats().dataSize,'',status,lag].join('|'));`,
    },
    true
  );
  const [summary, ...replicas] = output.split('\n');
  const [count, bytes, slow, status, lag] = summary.split(/[|\t]/);
  const connections = Number(count);
  const sizeBytes = Number(bytes);
  if (
    !Number.isFinite(connections) ||
    !Number.isFinite(sizeBytes) ||
    (status !== 'standalone' &&
      status !== 'primary' &&
      status !== 'replica' &&
      status !== 'degraded')
  )
    throw new Error('Invalid database metrics');
  const result: EngineMetrics = {
    connections,
    sizeBytes,
    replication: status,
    failover: false,
    pointInTimeRecovery: false,
  };
  if (slow && Number.isFinite(Number(slow))) result.slowQueries = Number(slow);
  if (lag && Number.isFinite(Number(lag))) result.lagSeconds = Math.max(0, Number(lag));
  if (input.templateId === 'mysql' && replicas.length) {
    // SHOW REPLICA STATUS columns in 8.4 / 9. Use the worst channel, and
    // withhold lag if either the I/O or SQL replication thread is stopped.
    const rows = replicas.map((row) => row.split('\t'));
    const worst = Math.max(...rows.map((columns) => Number(columns[32])));
    result.replication = rows.every((columns) => columns[10] === 'Yes' && columns[11] === 'Yes')
      ? 'replica'
      : 'degraded';
    if (result.replication === 'replica' && Number.isFinite(worst)) result.lagSeconds = worst;
  }
  return result;
}

export async function setReader(input: EngineInput, password: string | null) {
  const dbName = input.databaseName;
  await query(
    input,
    password === null
      ? {
          postgres: `DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='${reader}') THEN
      DROP OWNED BY ${reader}; DROP ROLE ${reader}; END IF; END $$;`,
          mysql: `DROP USER IF EXISTS '${reader}'@'%';`,
          mongo: `db.dropUser('${reader}');`,
        }
      : {
          postgres: `BEGIN;
      DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='${reader}') THEN CREATE ROLE ${reader}; END IF; END $$;
      ALTER ROLE ${reader} LOGIN PASSWORD ${sql(password)};
      GRANT CONNECT ON DATABASE "${dbName}" TO ${reader};
      GRANT USAGE ON SCHEMA public TO ${reader};
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${reader};
      ALTER DEFAULT PRIVILEGES FOR ROLE "${input.username}" IN SCHEMA public GRANT SELECT ON TABLES TO ${reader};
      COMMIT;`,
          mysql: `CREATE USER IF NOT EXISTS '${reader}'@'%' IDENTIFIED BY ${sql(password)};
      ALTER USER '${reader}'@'%' IDENTIFIED BY ${sql(password)};
      GRANT SELECT ON ${mysqlGrantDb(dbName)}.* TO '${reader}'@'%';`,
          mongo: `const roles=[{role:'read',db:'${dbName}'}];
      if(db.getUser('${reader}')) db.updateUser('${reader}',{pwd:replacement,roles});
      else db.createUser({user:'${reader}',pwd:replacement,roles});`,
        },
    true,
    password
  );
}
