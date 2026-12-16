/** @vitest-environment node */
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, symlink, rm, stat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Types } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AIRunnerJob from '@/models/AIRunnerJob';
import {
  allocateTemporaryCopy,
  cleanupTemporaryCopy,
  populateTemporaryCopy,
  removeTemporaryCopy,
} from './temporary-copy';

vi.mock('@/models/AIRunnerJob', () => ({
  default: { findOneAndUpdate: vi.fn().mockResolvedValue({}), updateOne: vi.fn() },
}));
type Job = Parameters<typeof allocateTemporaryCopy>[0];
describe('Temporary Copy', () => {
  let source: string;
  const jobs: Job[] = [];
  beforeEach(async () => {
    source = await mkdtemp('/tmp/servermon-source-');
  });
  afterEach(async () => {
    for (const job of jobs.splice(0)) await removeTemporaryCopy(job);
    await rm(source, { recursive: true, force: true, maxRetries: 3 });
  });
  async function prepare(attemptCount = 1) {
    const job = { _id: 'job-test', runId: 'run-test', attemptCount } as unknown as Job;
    jobs.push(job);
    const root = await allocateTemporaryCopy(job);
    const copy = await populateTemporaryCopy(
      root,
      source,
      source + '-logs',
      new AbortController().signal
    );
    return { job, copy };
  }
  it('copies Git history, dirty index, hidden files and internal links independently in parallel', async () => {
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=Tester', '-c', 'user.email=test@example.invalid', ...args],
        { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }
      );
    git(source, 'init', '-q');
    await writeFile(path.join(source, 'file'), 'original');
    git(source, 'add', 'file');
    git(source, 'commit', '-qm', 'first');
    await writeFile(path.join(source, 'file'), 'staged');
    git(source, 'add', 'file');
    await writeFile(path.join(source, 'file'), 'edited');
    await writeFile(path.join(source, '.hidden'), 'secret', { mode: 0o700 });
    await symlink('file', path.join(source, 'link'));
    const [a, b] = await Promise.all([prepare(), prepare(2)]);
    expect(a.copy).not.toEqual(b.copy);
    expect(git(a.copy, 'log', '-1', '--format=%s').trim()).toBe('first');
    expect(git(a.copy, 'show', ':file')).toBe('staged');
    expect((await stat(path.join(a.copy, '.hidden'))).mode & 0o700).toBe(0o700);
    await writeFile(path.join(a.copy, 'link'), 'first run');
    expect(await readFile(path.join(b.copy, 'file'), 'utf8')).toBe('edited');
    await writeFile(path.join(b.copy, 'file'), 'second run');
    git(a.copy, 'commit', '-qam', 'temporary');
    expect(git(source, 'log', '-1', '--format=%s').trim()).toBe('first');
    expect(await readFile(path.join(source, 'file'), 'utf8')).toBe('edited');
    for (const { job, copy } of [a, b]) {
      await cleanupTemporaryCopy(job);
      expect(AIRunnerJob.updateOne).toHaveBeenCalledWith(
        expect.objectContaining({ temporaryCopyPath: job.temporaryCopyPath }),
        { $unset: { temporaryCopyPath: 1 } }
      );
      await expect(stat(copy)).rejects.toMatchObject({ code: 'ENOENT' });
      await removeTemporaryCopy(job);
    }
  });
  it('rejects external symlinks and removes partial copies', async () => {
    await symlink(source, path.join(source, 'escape'));
    await expect(prepare()).rejects.toThrow('Unsafe workspace symlink');
    await cleanupTemporaryCopy(jobs[0]);
    await expect(stat(jobs[0].temporaryCopyPath!)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('rejects linked Git metadata without changing the source', async () => {
    await writeFile(path.join(source, '.git'), 'gitdir: /elsewhere');
    await expect(prepare()).rejects.toThrow('self-contained');
  });
  it('refuses unrelated paths, mismatched attempts and ownership', async () => {
    const { job } = await prepare();
    await expect(removeTemporaryCopy({ ...job, temporaryCopyPath: source })).rejects.toThrow(
      'Invalid'
    );
    await expect(removeTemporaryCopy({ ...job, attemptCount: 2 })).rejects.toThrow('Invalid');
    await expect(removeTemporaryCopy({ ...job, _id: new Types.ObjectId() })).rejects.toThrow(
      'ownership'
    );
    expect((await stat(source)).isDirectory()).toBe(true);
  });
  it('excludes runner worktrees and leaves no copy on cancellation', async () => {
    await mkdir(path.join(source, '.worktrees/ai-runner'), { recursive: true });
    const { job, copy } = await prepare();
    await expect(stat(path.join(copy, '.worktrees/ai-runner'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    const other = { ...job, attemptCount: 3 };
    jobs.push(other);
    const root = await allocateTemporaryCopy(other);
    await expect(
      populateTemporaryCopy(root, source, source + '-logs', AbortSignal.abort())
    ).rejects.toThrow();
    await cleanupTemporaryCopy(other);
    await expect(stat(root)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
