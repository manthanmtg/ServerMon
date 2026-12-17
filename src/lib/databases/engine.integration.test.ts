// @vitest-environment node
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import {
  type EngineInput,
  queryApplication,
  prepareEngine,
  probeEngine,
  rotatePassword,
  engineMetrics,
  setReader,
} from './engine';
import { previewEngine } from './previewEngine';
import { verifyListener } from './engineTls';
import { getDatabaseTemplates } from './templates';

const run = promisify(execFile);
const random = () => randomBytes(16).toString('hex');
const docker = async (...args: string[]) =>
  (await run('docker', args, { timeout: 60000 })).stdout.trim();

it
  .skipIf(process.env.DATABASE_ENGINE_DOCKER !== '1')
  .each(getDatabaseTemplates().flatMap((t) => t.versions.map((version) => ({ ...t, version }))))(
  'checks $id:$version TLS, rotation and existing-volume restart',
  async (template) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sm-db-e2e-'));
    const name = 'sm-db-' + random();
    const input: EngineInput = {
      templateId: template.id,
      version: template.version,
      image: template.image + ':' + template.version,
      databaseName: 'order_db',
      username: 'orders',
      password: random() + "'\\$!",
      adminPassword: random(),
      containerName: name,
      host: 'orders.example.com',
      dataPath: path.join(dir, 'data'),
      sslMode: 'require',
      fresh: true,
    };
    const start = async () => {
      const { beforeImage, afterImage } = await prepareEngine(input);
      input.containerId = await docker(
        'run',
        '-d',
        '--name',
        name,
        '--network',
        name,
        '-p',
        '127.0.0.1::' + template.internalPort,
        '-v',
        input.dataPath + ':' + template.dataMountPath,
        ...beforeImage,
        input.image,
        ...afterImage
      );
      input.port = Number(
        (await docker('port', name, String(template.internalPort))).split(':').pop()
      );
      expect(input.port).toBeGreaterThan(0);
      for (let attempt = 0; attempt < 55; attempt++) {
        try {
          await probeEngine(input);
          return;
        } catch {
          if ((await docker('inspect', '-f', '{{.State.Running}}', name)) !== 'true')
            throw new Error('Database stopped before readiness');
          await delay(1000);
        }
      }
      throw new Error('Readiness timed out');
    };
    await mkdir(input.dataPath);
    await docker('network', 'create', name);
    try {
      await start();
      expect(
        (await readdir(path.join(dir, 'bootstrap'))).filter((f) => f !== 'pg_hba.conf')
      ).toEqual([]);
      expect(await engineMetrics(input)).toMatchObject({
        replication: 'standalone',
        failover: false,
      });
      await expect(
        verifyListener({ ...input, containerName: 'wrong.example.com' })
      ).rejects.toThrow('TLS identity');
      await expect(probeEngine({ ...input, sslMode: 'disable' })).rejects.toThrow(
        'Database query failed'
      );
      expect((await previewEngine(input, { offset: 0 })).tables).toEqual([]);
      await queryApplication(
        input,
        template.id === 'mongo'
          ? "app.getCollection('sample').insertMany(Array.from({length:11},(_,n)=>({value:'demo',n}))); void 0;"
          : 'CREATE TABLE sample (value varchar(12)); INSERT INTO sample VALUES ' +
              Array(11).fill("('demo')").join(',') +
              ';'
      );
      const { tables } = await previewEngine(input, { offset: 0 });
      expect(tables).toEqual([
        template.id === 'postgres' ? { namespace: 'public', name: 'sample' } : { name: 'sample' },
      ]);
      const first = await previewEngine(input, { table: tables[0], offset: 0 });
      expect(first.more).toBe(true);
      expect(first.rows).toHaveLength(10);
      expect(JSON.parse(first.rows[0])).toMatchObject({ value: 'demo' });
      const last = await previewEngine(input, { table: tables[0], offset: 10 });
      expect(last.rows).toHaveLength(1);
      expect(last.more).toBe(false);
      await setReader(input, random());
      await setReader(input, null);
      const password = random() + "'\\$!";
      await rotatePassword(input, password);
      await expect(probeEngine(input)).rejects.toThrow('Database query failed');
      input.password = password;
      await probeEngine(input);
      input.fresh = false;
      const renewal = await prepareEngine({ ...input, host: 'renamed.example.com' });
      await expect(verifyListener(input)).rejects.toThrow('TLS identity');
      await renewal.rollbackTls();
      await verifyListener(input);
      await docker('stop', name);
      await docker('rm', '-v', name);
      await start();
    } finally {
      if (input.containerId) await docker('rm', '-fv', input.containerId).catch(() => undefined);
      await docker('network', 'rm', name);
      await rm(dir, { recursive: true, force: true });
    }
  },
  180000
);
