/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('child_process', () => ({
  exec: vi.fn(),
  execFile: vi.fn(),
}));

vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readdirSync: vi.fn(),
}));

vi.mock('os', () => ({
  homedir: vi.fn().mockReturnValue('/home/testuser'),
  userInfo: vi.fn().mockReturnValue({ username: 'testuser' }),
}));

import { execFile } from 'child_process';
import * as fs from 'fs';
import {
  getProcessResourceUsage,
  detectGitInfo,
  killProcess,
  discoverHomeDirs,
} from './process-utils';

function mockExecFile(stdout: string, error: Error | null = null) {
  vi.mocked(execFile).mockImplementation(
    // Paired explanation: using unknown and casting for child_process.execFile mock
    ((
      _file: string,
      _args: string[],
      _opts: unknown,
      cb: (err: Error | null, stdout: string, stderr: string) => void
    ) => {
      cb(error, stdout, '');
    }) as never
  );
}

describe('process-utils', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getProcessResourceUsage()', () => {
    it('parses ps output correctly', async () => {
      mockExecFile('%CPU %MEM   RSS\n  2.5  1.2 102400');
      const usage = await getProcessResourceUsage(1234);
      expect(usage.cpuPercent).toBe(2.5);
      expect(usage.memoryPercent).toBe(1.2);
      expect(usage.memoryBytes).toBe(102400 * 1024);
      expect(execFile).toHaveBeenCalledWith(
        'ps',
        ['-p', '1234', '-o', '%cpu,%mem,rss'],
        { timeout: 5000 },
        expect.any(Function)
      );
    });

    it('rejects non-positive or non-integer pids without spawning ps', async () => {
      expect(await getProcessResourceUsage(0)).toEqual({
        cpuPercent: 0,
        memoryPercent: 0,
        memoryBytes: 0,
      });
      expect(await getProcessResourceUsage(-5)).toEqual({
        cpuPercent: 0,
        memoryPercent: 0,
        memoryBytes: 0,
      });
      expect(await getProcessResourceUsage(Number.NaN)).toEqual({
        cpuPercent: 0,
        memoryPercent: 0,
        memoryBytes: 0,
      });
      expect(await getProcessResourceUsage(12.5)).toEqual({
        cpuPercent: 0,
        memoryPercent: 0,
        memoryBytes: 0,
      });
      expect(execFile).not.toHaveBeenCalled();
    });

    it('returns zeros when ps fails', async () => {
      mockExecFile('', new Error('No such process'));
      const usage = await getProcessResourceUsage(99999);
      expect(usage.cpuPercent).toBe(0);
      expect(usage.memoryPercent).toBe(0);
      expect(usage.memoryBytes).toBe(0);
    });

    it('returns zeros when output has insufficient lines', async () => {
      mockExecFile('%CPU %MEM RSS');
      const usage = await getProcessResourceUsage(1234);
      expect(usage.cpuPercent).toBe(0);
      expect(usage.memoryPercent).toBe(0);
    });

    it('handles non-numeric values gracefully', async () => {
      mockExecFile('%CPU %MEM   RSS\n  N/A  N/A   0');
      const usage = await getProcessResourceUsage(1234);
      expect(usage.cpuPercent).toBe(0);
      expect(usage.memoryPercent).toBe(0);
    });
  });

  describe('detectGitInfo()', () => {
    it('returns empty object for empty cwd', async () => {
      const info = await detectGitInfo('');
      expect(info).toEqual({});
    });

    it('returns empty object when cwd is ~', async () => {
      const info = await detectGitInfo('~');
      expect(info).toEqual({});
    });

    it('returns empty object when cwd contains a null byte', async () => {
      const info = await detectGitInfo('/tmp/repo\0evil');
      expect(info).toEqual({});
      expect(execFile).not.toHaveBeenCalled();
    });

    it('parses repository and branch from git output', async () => {
      let callCount = 0;
      vi.mocked(execFile).mockImplementation(
        // Paired explanation: using unknown and casting for child_process.execFile mock
        ((
          _file: string,
          _args: string[],
          _opts: unknown,
          cb: (err: Error | null, stdout: string, stderr: string) => void
        ) => {
          callCount++;
          if (callCount === 1) cb(null, '/home/user/my-repo\n', '');
          else cb(null, 'feature/test\n', '');
        }) as never
      );

      const info = await detectGitInfo('/home/user/my-repo');
      expect(info.repository).toBe('my-repo');
      expect(info.branch).toBe('feature/test');
    });

    it('passes cwd with shell metacharacters directly to execFile without a shell', async () => {
      mockExecFile('', new Error('not a git repo'));
      const maliciousCwd = '/tmp/repo"; touch /tmp/pwned; $(id)';
      const info = await detectGitInfo(maliciousCwd);
      expect(info).toEqual({});
      expect(execFile).toHaveBeenCalledWith(
        'git',
        ['-C', maliciousCwd, 'rev-parse', '--show-toplevel'],
        { timeout: 5000 },
        expect.any(Function)
      );
      expect(execFile).toHaveBeenCalledWith(
        'git',
        ['-C', maliciousCwd, 'rev-parse', '--abbrev-ref', 'HEAD'],
        { timeout: 5000 },
        expect.any(Function)
      );
    });

    it('returns empty object when git command fails', async () => {
      mockExecFile('', new Error('not a git repo'));
      const info = await detectGitInfo('/tmp');
      expect(info).toEqual({});
    });
  });

  describe('killProcess()', () => {
    it('returns true when process.kill succeeds', async () => {
      const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
      const result = await killProcess(1234, 'SIGTERM');
      expect(result).toBe(true);
      expect(killSpy).toHaveBeenCalledWith(1234, 'SIGTERM');
      killSpy.mockRestore();
    });

    it('returns false when process.kill throws (process not found)', async () => {
      const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => {
        throw new Error('ESRCH: No such process');
      });
      const result = await killProcess(99999, 'SIGKILL');
      expect(result).toBe(false);
      killSpy.mockRestore();
    });

    it('defaults to SIGTERM when no signal provided', async () => {
      const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
      const result = await killProcess(1234);
      expect(result).toBe(true);
      expect(killSpy).toHaveBeenCalledWith(1234, 'SIGTERM');
      killSpy.mockRestore();
    });
  });

  describe('discoverHomeDirs()', () => {
    it('includes current user home directory', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readdirSync).mockReturnValue([]);

      const dirs = discoverHomeDirs();
      expect(dirs.some((d) => d.username === 'testuser' && d.homeDir === '/home/testuser')).toBe(
        true
      );
    });

    it('skips non-existent directories', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      vi.mocked(fs.readdirSync).mockReturnValue([]);

      const dirs = discoverHomeDirs();
      expect(dirs).toHaveLength(0);
    });

    it('skips dot-prefixed entries', () => {
      vi.mocked(fs.existsSync).mockImplementation(((p: string) => {
        // Only /home exists and /home/user, skip /home/.hidden
        return p === '/home' || p === '/home/testuser' || p === '/home/user';
      }) as never);
      vi.mocked(fs.readdirSync).mockReturnValue(['.hidden', 'user'] as never);

      const dirs = discoverHomeDirs();
      const hidden = dirs.find((d) => d.username === '.hidden');
      expect(hidden).toBeUndefined();
    });

    it('de-duplicates home directories', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      // Return testuser in /home/testuser to match the current user's home
      vi.mocked(fs.readdirSync).mockReturnValue(['testuser'] as never);

      const dirs = discoverHomeDirs();
      const dupes = dirs.filter((d) => d.homeDir === '/home/testuser');
      expect(dupes).toHaveLength(1);
    });
  });
});
