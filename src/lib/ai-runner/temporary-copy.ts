import { execFile } from 'node:child_process';
import {
  chmod,
  chown,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { createLogger } from '@/lib/logger';
import AIRunnerJob, { type IAIRunnerJob } from '@/models/AIRunnerJob';
import { isAIRunnerExecutionAlive } from './execution';

const log = createLogger('ai-runner:temporary-copy');
const execute = promisify(execFile);
type CopyJob = Pick<
  IAIRunnerJob,
  | '_id'
  | 'runId'
  | 'attemptCount'
  | 'temporaryCopyPath'
  | 'childPid'
  | 'executionUnit'
  | 'executionRef'
>;

function prefix(job: CopyJob) {
  const id = String(job.runId);
  if (!/^[a-zA-Z0-9_-]+$/.test(id) || !Number.isSafeInteger(job.attemptCount)) {
    throw new Error('Invalid Temporary Copy identity');
  }
  return '/tmp/servermon-ai-' + id + '-' + job.attemptCount + '-';
}

export async function allocateTemporaryCopy(job: CopyJob) {
  const root = await mkdtemp(prefix(job));
  try {
    await writeFile(path.join(root, '.owner'), String(job._id), { flag: 'wx', mode: 0o600 });
    const claimed = await AIRunnerJob.findOneAndUpdate(
      {
        _id: job._id,
        status: 'running',
        attemptCount: job.attemptCount,
        temporaryCopyPath: { $exists: false },
      },
      { $set: { temporaryCopyPath: root } }
    );
    if (!claimed) throw new Error('Temporary Copy job is no longer active');
    job.temporaryCopyPath = root;
    return root;
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

export async function populateTemporaryCopy(
  root: string,
  source: string,
  artifactDir: string,
  signal: AbortSignal,
  runAsUser?: string
) {
  const workspace = path.join(root, 'workspace');
  await mkdir(workspace, { mode: 0o700 });
  const args = [
    path.resolve('src/lib/ai-runner/copy-files.mjs'),
    await realpath(source),
    workspace,
    await realpath(artifactDir).catch((error) => {
      if (error.code === 'ENOENT') return path.resolve(artifactDir);
      throw error;
    }),
  ];
  let program = process.execPath;
  if (runAsUser) {
    const uid = Number((await execute('id', ['-u', runAsUser])).stdout.trim());
    if (uid !== process.getuid?.()) {
      // Only this account can enter workspace. The worker retains the ownership marker.
      await chown(workspace, uid, -1);
      await chmod(root, 0o711);
      args.unshift('-n', '-u', runAsUser, '--', program);
      program = 'sudo';
    }
  }
  // Wait for the child to close even on cancellation, before removing its destination.
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const child = execFile(
      program,
      args,
      { env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV } },
      (error, _, stderr) => {
        signal.removeEventListener('abort', abort);
        if (error) reject(new Error(stderr.trim() || error.message));
        else resolve();
      }
    );
    function abort() {
      child.kill('SIGTERM');
    }
    signal.addEventListener('abort', abort, { once: true });
  });
  return workspace;
}

export async function removeTemporaryCopy(job: CopyJob) {
  const root = job.temporaryCopyPath;
  if (!root) return;
  const expected = prefix(job);
  if (!root.startsWith(expected) || !/^[a-zA-Z0-9]{6}$/.test(root.slice(expected.length))) {
    throw new Error('Invalid Temporary Copy path');
  }
  const stat = await lstat(root).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat) return;
  const marker = path.join(root, '.owner');
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    stat.mode & 0o022 ||
    !(await lstat(marker)).isFile() ||
    (await readFile(marker, 'utf8')) !== String(job._id)
  ) {
    throw new Error('Temporary Copy ownership mismatch');
  }
  // Keep the marker until all user files are gone so a partial cleanup is retryable.
  await rm(path.join(root, 'workspace'), { recursive: true, force: true, maxRetries: 3 });
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}

// The persisted path doubles as a cleanup request if a worker crashes or removal fails.
export async function cleanupTemporaryCopy(job: CopyJob) {
  if (!job.temporaryCopyPath) return;
  try {
    if (
      isAIRunnerExecutionAlive({
        pid: job.childPid ?? job.executionRef?.pid,
        processGroupId: job.executionRef?.processGroupId,
        unitName: job.executionUnit ?? job.executionRef?.unitName,
      })
    )
      return;
    await removeTemporaryCopy(job);
    await AIRunnerJob.updateOne(
      { _id: job._id, attemptCount: job.attemptCount, temporaryCopyPath: job.temporaryCopyPath },
      { $unset: { temporaryCopyPath: 1 } }
    );
  } catch (error) {
    log.warn('Temporary Copy cleanup deferred for job ' + String(job._id), error);
  }
}
