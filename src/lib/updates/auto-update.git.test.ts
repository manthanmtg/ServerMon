/** @vitest-environment node */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  runLocalAutoUpdateOnce,
  saveAutoUpdateSettings,
  loadAutoUpdateSettings,
} from './auto-update';
import { systemUpdateService } from './system-service';

vi.mock('./system-service', () => ({
  systemUpdateService: {
    triggerUpdate: vi.fn().mockResolvedValue({ success: true, runId: 'retry' }),
    recordSkippedUpdateRun: vi.fn().mockResolvedValue({ runId: 'skip' }),
  },
}));

it('retries when a pull advanced the checkout but the running build is still old', async () => {
  const root = await mkdtemp(join(tmpdir(), 'servermon-source-'));
  try {
    const repo = join(root, 'repo');
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'stable', 'origin');
    const commit = (title: string) => {
      git(
        '-C',
        'origin',
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.org',
        'commit',
        '--no-gpg-sign',
        '--allow-empty',
        '-qm',
        title
      );
      return git('-C', 'origin', 'rev-parse', 'HEAD');
    };
    const old = commit('First build');
    git('clone', '-q', 'origin', repo);
    vi.stubEnv('SERVERMON_AUTO_UPDATE_CONFIG', join(root, 'settings.json'));
    vi.stubEnv('SERVERMON_INSTALL_MODE', 'source');
    vi.stubEnv('SERVERMON_SOURCE_REF', 'stable');
    vi.stubEnv('SERVERMON_REPO_DIR', repo);
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    await mkdir(join(root, '.next'));
    await writeFile(join(root, '.next', 'servermon-source-commit'), old + '\n');
    await saveAutoUpdateSettings({ enabled: true, time: '03:00', timezone: 'UTC' });
    const initial = await runLocalAutoUpdateOnce(new Date('2026-04-25T03:00:00Z'));
    expect(initial).toMatchObject({ launched: false, reason: 'no-updates' });
    expect(systemUpdateService.recordSkippedUpdateRun).toHaveBeenCalledWith(
      expect.stringContaining(`origin/stable ${old.slice(0, 12)} First build`),
      'servermon',
      'scheduled'
    );
    expect(systemUpdateService.triggerUpdate).not.toHaveBeenCalled();

    // Simulate the updater pulling successfully but failing before activating the new build.
    const latest = commit('Fix scheduled checks');
    git('-C', repo, 'pull', '--quiet', '--ff-only');
    expect(git('-C', repo, 'rev-parse', 'HEAD')).toBe(latest);

    const result = await runLocalAutoUpdateOnce(new Date('2026-04-26T03:00:00Z'));
    expect(result.launched).toBe(true);
    expect(systemUpdateService.triggerUpdate).toHaveBeenCalledWith({ trigger: 'scheduled' });
    expect((await loadAutoUpdateSettings()).lastRunMessage).toContain(
      `origin/stable ${latest.slice(0, 12)} Fix scheduled checks`
    );
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
