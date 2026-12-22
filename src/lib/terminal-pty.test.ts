/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockExistsSync = vi.hoisted(() => vi.fn<(path: string) => boolean>());
const mockSpawn = vi.hoisted(() => vi.fn());

vi.mock('node:fs', () => ({
  existsSync: mockExistsSync,
}));

vi.mock('node-pty', () => ({
  spawn: mockSpawn,
}));

import { spawnTerminal, terminalEnvironment } from './terminal-pty';

describe('terminalEnvironment', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('includes only allowlisted environment variables', () => {
    process.env = {
      NODE_ENV: 'test',
      HOME: '/home/admin',
      USER: 'admin',
      LOGNAME: 'admin',
      PATH: '/usr/bin:/bin',
      SHELL: '/bin/bash',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'C.UTF-8',
      LC_CTYPE: 'UTF-8',
      TZ: 'UTC',
      TMPDIR: '/tmp',
      SystemRoot: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\admin',
      COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
      PATHEXT: '.EXE;.CMD',
      MONGO_URI: 'mongodb://secret',
      JWT_SECRET: 'super-secret',
      SERVERMON_DATABASE_KEY: 'deadbeef',
      AWS_SECRET_ACCESS_KEY: 'should-not-leak',
    };

    expect(terminalEnvironment()).toEqual({
      HOME: '/home/admin',
      USER: 'admin',
      LOGNAME: 'admin',
      PATH: '/usr/bin:/bin',
      SHELL: '/bin/bash',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'C.UTF-8',
      LC_CTYPE: 'UTF-8',
      TZ: 'UTC',
      TMPDIR: '/tmp',
      SystemRoot: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\admin',
      COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
      PATHEXT: '.EXE;.CMD',
    });
  });

  it('omits empty and undefined allowlisted values', () => {
    process.env = {
      NODE_ENV: 'test',
      HOME: '/root',
      USER: '',
      PATH: undefined,
      LANG: 'C.UTF-8',
    };

    expect(terminalEnvironment()).toEqual({
      HOME: '/root',
      LANG: 'C.UTF-8',
    });
  });

  it('returns an empty object when no allowlisted variables are set', () => {
    process.env = {
      NODE_ENV: 'test',
      JWT_SECRET: 'only-secret',
    };

    expect(terminalEnvironment()).toEqual({});
  });
});

describe('spawnTerminal', () => {
  const originalEnv = process.env;
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

  const setPlatform = (platform: NodeJS.Platform) => {
    Object.defineProperty(process, 'platform', {
      value: platform,
      configurable: true,
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = {
      NODE_ENV: 'test',
      HOME: '/root',
      PATH: '/usr/bin:/bin',
      JWT_SECRET: 'must-not-pass',
    };
    setPlatform('linux');
    mockExistsSync.mockReturnValue(false);
    mockSpawn.mockReturnValue({ pid: 1234 });
  });

  afterEach(() => {
    process.env = originalEnv;
    if (originalPlatform) {
      Object.defineProperty(process, 'platform', originalPlatform);
    }
  });

  it('spawns process.env.SHELL with sanitized env and cwd fallback', () => {
    process.env.SHELL = '/bin/zsh';

    const pty = spawnTerminal(null, 120, 40);

    expect(pty).toEqual({ pid: 1234 });
    expect(mockSpawn).toHaveBeenCalledWith('/bin/zsh', [], {
      name: 'xterm-256color',
      cols: 120,
      rows: 40,
      cwd: process.cwd(),
      env: {
        HOME: '/root',
        PATH: '/usr/bin:/bin',
        SHELL: '/bin/zsh',
      },
    });
  });

  it('falls back to the first existing standard shell when SHELL is unset', () => {
    mockExistsSync.mockImplementation((path) => path === '/bin/bash' || path === '/bin/sh');

    spawnTerminal({}, 80, 24);

    expect(mockSpawn).toHaveBeenCalledWith(
      '/bin/bash',
      [],
      expect.objectContaining({
        cols: 80,
        rows: 24,
      })
    );
  });

  it('falls back to "sh" when SHELL is unset and no standard shell path exists', () => {
    mockExistsSync.mockReturnValue(false);

    spawnTerminal(null, 80, 24);

    expect(mockSpawn).toHaveBeenCalledWith('sh', [], expect.any(Object));
  });

  it('uses defaultDirectory when it exists and falls back to cwd otherwise', () => {
    process.env.SHELL = '/bin/bash';
    mockExistsSync.mockImplementation((path) => path === '/srv/app');

    spawnTerminal({ defaultDirectory: '/srv/app' }, 100, 30);
    expect(mockSpawn).toHaveBeenLastCalledWith(
      '/bin/bash',
      [],
      expect.objectContaining({ cwd: '/srv/app' })
    );

    spawnTerminal({ defaultDirectory: '/missing/dir' }, 100, 30);
    expect(mockSpawn).toHaveBeenLastCalledWith(
      '/bin/bash',
      [],
      expect.objectContaining({ cwd: process.cwd() })
    );
  });

  it('uses su - <user> when loginAsUser is set on non-Windows platforms', () => {
    spawnTerminal({ loginAsUser: 'deploy' }, 90, 28);

    expect(mockSpawn).toHaveBeenCalledWith(
      'su',
      ['-', 'deploy'],
      expect.objectContaining({
        name: 'xterm-256color',
        cols: 90,
        rows: 28,
      })
    );
  });

  it('rejects loginAsUser values starting with a dash to prevent flag injection', () => {
    expect(() => spawnTerminal({ loginAsUser: '-s' }, 80, 24)).toThrow(
      'Invalid terminal login user'
    );
    expect(() => spawnTerminal({ loginAsUser: '--command=id' }, 80, 24)).toThrow(
      'Invalid terminal login user'
    );
    expect(mockSpawn).not.toHaveBeenCalled();
  });

  it('spawns powershell.exe on Windows even when loginAsUser is configured', () => {
    setPlatform('win32');

    spawnTerminal({ loginAsUser: '-ignored-on-windows' }, 100, 30);

    expect(mockSpawn).toHaveBeenCalledWith(
      'powershell.exe',
      [],
      expect.objectContaining({
        name: 'xterm-256color',
        cols: 100,
        rows: 30,
      })
    );
  });
});
