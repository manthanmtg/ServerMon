import { execFile, spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { ENGINE_CA_PATH, MONGO_ADMIN, type EngineInput } from './engine';

function container(input: EngineInput) {
  if (!input.containerId || !/^[0-9a-f]{64}$/.test(input.containerId))
    throw new Error('A verified container ID is required');
  return input.containerId;
}

const timeout = 60 * 60 * 1000;

// Only positional, non-secret arguments cross Docker's process boundary. The shell
// consumes one credential header and leaves the binary archive on stdin for restore.
function command(input: EngineInput, restore: boolean) {
  const tls = input.sslMode !== 'disable';
  const args = [input.username, input.databaseName, ENGINE_CA_PATH];
  const credentials = [input.password];
  if ([input.password, input.adminPassword].some((s) => /[\0\r\n]/.test(s))) {
    throw new Error('Invalid backup credentials');
  }
  switch (input.templateId) {
    case 'postgres':
      return {
        tool: 'pg_dump',
        consistency: 'PostgreSQL transaction snapshot',
        args,
        credentials,
        script: `IFS= read -r PGPASSWORD
export PGPASSWORD PGHOST=127.0.0.1 PGUSER="$1" PGDATABASE="$2" PGSSLROOTCERT="$3" PGSSLMODE=${tls ? 'verify-full' : 'disable'}
exec ${restore ? 'pg_restore --no-owner --no-privileges --single-transaction --exit-on-error -d "$2"' : 'pg_dump --format=custom --no-owner --no-privileges'}`,
      };
    case 'mysql':
      return {
        tool: 'mysqldump',
        consistency: 'MySQL single-database table locks',
        args,
        credentials: [
          'password="' + input.password.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"',
        ],
        script: `IFS= read -r option
exec ${restore ? 'mysql' : 'mysqldump'} --defaults-extra-file=<(printf '%s\\n' '[client]' "$option") ${restore ? '--binary-mode --local-infile=0' : '--quick --lock-tables --skip-add-drop-table --no-tablespaces --set-gtid-purged=OFF --hex-blob --routines --events --triggers'} --host=127.0.0.1 --user="$1" ${tls ? '--ssl-mode=VERIFY_IDENTITY --ssl-ca="$3"' : '--ssl-mode=DISABLED'} "$2"`,
      };
    case 'mongo': {
      const ssl = tls ? '--ssl --sslCAFile "$3"' : '';
      const shell = `mongosh --quiet --norc --host 127.0.0.1 ${tls ? '--tls --tlsCAFile "$ca"' : ''} --eval`;
      const auth = `const a=db.getSiblingDB("admin"); a.auth("${MONGO_ADMIN}",process.env.ADMIN_PASSWORD);`;
      // The lock owner lives inside the container, so worker termination does
      // not skip the unlock. Bound the dump even when remote storage stalls.
      const lock = `IFS= read -r ADMIN_PASSWORD
export ADMIN_PASSWORD
ca="$3"
unlock() { ${shell} '${auth} if (!a.runCommand({fsyncUnlock:1}).ok) quit(1)' </dev/null >&2; }
${shell} '${auth} if (!a.runCommand({fsync:1,lock:true}).ok) quit(1)' </dev/null >&2
trap 'rm -f "$cfg"; unlock' EXIT`;
      return {
        tool: 'mongodump',
        consistency: 'MongoDB write suspension (fsyncLock)',
        args,
        credentials: [
          JSON.stringify({ password: input.password }),
          ...(restore ? [] : [input.adminPassword]),
        ],
        script: `IFS= read -r config
cfg=$(mktemp /dev/shm/sm-backup.XXXXXX)
trap 'rm -f "$cfg"' EXIT
printf '%s' "$config" > "$cfg"
${restore ? '' : lock}
timeout 3300 ${restore ? 'mongorestore --stopOnError --nsInclude="$2.*"' : 'mongodump --db="$2"'} --archive --host=127.0.0.1 --username="$1" --authenticationDatabase=admin --config="$cfg" ${ssl}`,
      };
    }
  }
}

export async function backupTool(input: EngineInput) {
  const { tool, consistency } = command(input, false);
  const { stdout } = await promisify(execFile)(
    'docker',
    ['exec', container(input), tool, '--version'],
    { timeout: 15000, maxBuffer: 16384 }
  );
  const version = stdout.match(/\b\d+(?:\.\d+)+/)?.[0];
  if (!version) throw new Error('Cannot identify database backup tool version');
  return { tool: `${tool} ${version}`, consistency };
}

type Dump = { save: (stream: AsyncIterable<Buffer>) => Promise<void> };
type Restore = { load: AsyncIterable<Buffer> };

export async function runBackupTool(input: EngineInput, operation: Dump | Restore): Promise<void> {
  const { script, args, credentials } = command(input, 'load' in operation);
  const child = spawn(
    'docker',
    ['exec', '-i', container(input), 'bash', '-ec', script, 'sh', ...args],
    { stdio: ['pipe', 'pipe', 'ignore'], timeout, killSignal: 'SIGKILL' }
  );
  const done = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) =>
      code === 0 ? resolve() : reject(new Error('Native database command failed'))
    );
  });
  async function* stdin() {
    yield Buffer.from(credentials.join('\n') + '\n');
    if ('load' in operation) yield* operation.load;
  }
  try {
    if ('load' in operation) child.stdout.resume();
    await Promise.all([
      done,
      pipeline(stdin(), child.stdin),
      'save' in operation && operation.save(child.stdout),
    ]);
  } catch {
    child.kill('SIGKILL');
    throw new Error('save' in operation ? 'Database dump failed' : 'Database import failed');
  }
}
