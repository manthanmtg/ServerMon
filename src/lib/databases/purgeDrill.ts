import { randomBytes } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { IManagedDatabase } from '@/models/ManagedDatabase';
import { restoreBackup } from './backup';
import { prepareEngine, probeEngine, type EngineInput } from './engine';
import { docker, labels, requireState } from './runtime';
import { getDatabaseTemplate } from './templates';
import { setTimeout as delay } from 'node:timers/promises';

type DrillSource = Pick<
  IManagedDatabase,
  | 'templateId'
  | 'username'
  | 'databaseName'
  | 'version'
  | 'digest'
  | 'dataPath'
  | 'memoryMb'
  | 'cpus'
>;

export const drillDirectory = '.purge-drill';

// The caller verifies the retired instance directory and stops before deletion
// if the restore, login probe or cleanup fails. Never register a new instance.
export async function runPurgeDrill(id: string, backupId: string, db: DrillSource) {
  const image = db.digest;
  requireState(image && /^sha256:[a-f0-9]{64}$/.test(image), 'Missing pinned database image');
  const dir = path.join(path.dirname(db.dataPath), drillDirectory);
  const name = 'sm-drill-' + id;
  const target: EngineInput = {
    templateId: db.templateId,
    version: db.version,
    databaseName: db.databaseName,
    username: db.username,
    password: randomBytes(32).toString('hex'),
    adminPassword: randomBytes(32).toString('hex'),
    containerName: name,
    host: 'localhost',
    image,
    sslMode: 'require',
    fresh: true,
    dataPath: path.join(dir, 'data'),
  };
  // An interrupted worker may have left a mount. Never adopt or remove it.
  await mkdir(dir, { mode: 0o700 });
  try {
    await mkdir(target.dataPath, { mode: 0o700 });
    const args = await prepareEngine(target);
    const created = await docker([
      'create',
      '--name',
      name,
      ...labels(id, 'purge-drill'),
      '--network=none',
      '--add-host=' + name + ':127.0.0.1',
      '--restart=no',
      '--memory',
      String(db.memoryMb ?? 1024) + 'm',
      '--cpus',
      String(db.cpus ?? 1),
      '--mount',
      'type=bind,source=' +
        target.dataPath +
        ',target=' +
        getDatabaseTemplate(db.templateId).dataMountPath,
      ...args.beforeImage,
      image,
      ...args.afterImage,
    ]);
    requireState(/^[a-f0-9]{64}$/.test(created), 'Invalid drill container ID');
    target.containerId = created;
    await docker(['start', created]);
    const deadline = Date.now() + 90000;
    for (;;) {
      try {
        await probeEngine(target);
        break;
      } catch {
        requireState(
          Date.now() < deadline &&
            (await docker(['container', 'inspect', '-f', '{{.State.Running}}', created])) ===
              'true',
          'Disposable restore target failed to start'
        );
        await delay(1500);
      }
    }
    await restoreBackup(id, backupId, target);
  } finally {
    // Remove only the container created by this operation, including its anonymous volumes.
    if (target.containerId) await docker(['rm', '-fv', target.containerId]);
    await rm(dir, { recursive: true });
  }
}
