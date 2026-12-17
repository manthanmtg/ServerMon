// @vitest-environment node
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { createBackup, restoreBackup, verifyBackup } from './backup';
import { prepareEngine, probeEngine, type EngineInput } from './engine';

import { runPurgeDrill } from './purgeDrill';
import { getDatabaseTemplates } from './templates';

const docker = promisify(execFile);
const random = () => randomBytes(20).toString('hex');
const versions = getDatabaseTemplates().flatMap((template) =>
  template.versions.map((version) => [template.id, version] as const)
);

it.skipIf(process.env.DATABASE_RECOVERY_DOCKER !== '1').each(versions)(
  'restores an encrypted %s %s snapshot with TLS and fresh credentials',
  async (templateId, version) => {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'servermon-roundtrip-')));
    const containers: string[] = [];
    vi.stubEnv('SERVERMON_DATABASE_BACKUP_ROOT', dir);
    vi.stubEnv('SERVERMON_DATABASE_BACKUP_KEY', randomBytes(32).toString('hex'));

    async function launch() {
      const name = 'roundtrip-' + random();
      const input: EngineInput = {
        templateId,
        username: 'roundtrip',
        password: random(),
        adminPassword: random(),
        databaseName: 'payload',
        dataPath: path.join(dir, name, 'data'),
        containerName: name,
        host: 'localhost',
        sslMode: 'require',
        version,
        image: templateId + ':' + version,
        fresh: true,
      };
      await mkdir(input.dataPath, { recursive: true });
      const { beforeImage, afterImage } = await prepareEngine(input);
      const { stdout } = await docker('docker', [
        'run',
        '--name',
        name,
        '-d',
        '--network=none',
        '--add-host=' + name + ':127.0.0.1',
        ...beforeImage,
        input.image,
        ...afterImage,
      ]);
      input.containerId = stdout.trim();
      containers.push(input.containerId);
      for (let retry = 0; retry < 45; retry++) {
        try {
          await probeEngine(input);
          return input;
        } catch {
          const { stdout: state } = await docker('docker', [
            'inspect',
            '-f',
            '{{.State.Running}}',
            input.containerId,
          ]);
          if (state.trim() !== 'true') throw new Error('Engine exited before readiness');
          await delay(1000);
        }
      }
      throw new Error('Database readiness timed out');
    }
    function marker(input: EngineInput, create = false) {
      const sql = create
        ? 'CREATE TABLE sample (id INT); INSERT INTO sample VALUES (417);'
        : 'SELECT id FROM sample;';
      const shell = {
        postgres:
          'export PGPASSWORD="$password"; exec psql -h 127.0.0.1 -U roundtrip -d payload -c "' +
          sql +
          '"',
        mysql:
          'exec mysql --defaults-extra-file=<(echo "[client]"; echo "password=$password") -h 127.0.0.1 -u roundtrip payload -e "' +
          sql +
          '"',
        mongo: `export password; exec mongosh --quiet --tls --tlsCAFile /run/servermon/ca.crt --host 127.0.0.1 --eval 'db.getSiblingDB("admin").auth("roundtrip",process.env.password); db.getSiblingDB("payload").sample.${create ? 'insertOne({id:417})' : 'findOne().id'}'`,
      }[templateId];
      return new Promise<string>((resolve, reject) => {
        const child = execFile(
          'docker',
          ['exec', '-i', input.containerName, 'bash', '-ec', 'IFS= read -r password; ' + shell],
          (error, stdout) => (error ? reject(error) : resolve(stdout))
        );
        child.stdin?.end(input.password + '\n');
      });
    }
    try {
      const source = await launch();
      await marker(source, true);
      const { stdout: image } = await docker('docker', [
        'inspect',
        '-f',
        '{{.Image}}',
        source.containerId!,
      ]);
      const backup = await createBackup({ ...source, id: 'source' });
      // A MongoDB backup must release the write lock before it completes.
      if (templateId === 'mongo') await marker(source, true);
      await docker('docker', ['rm', '-fv', containers[0]]);
      containers.shift();
      await runPurgeDrill('source', backup.id, { ...source, digest: image.trim() });
      expect((await verifyBackup('source', backup.id)).restoredAt).toBeDefined();
      expect(
        (await docker('docker', ['ps', '-aq', '--filter', 'name=^/sm-drill-source$'])).stdout.trim()
      ).toBe('');
      const target = await launch();
      await restoreBackup('source', backup.id, target);
      expect(await marker(target)).toContain('417');
      expect((await verifyBackup('source', backup.id)).restoredAt).toBeDefined();
    } finally {
      vi.unstubAllEnvs();
      if (containers.length) await docker('docker', ['rm', '-fv', ...containers]);
      await rm(dir, { recursive: true, force: true });
    }
  },
  150000
);
