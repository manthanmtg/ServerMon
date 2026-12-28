/** @vitest-environment node */
import { execFile, spawn } from 'node:child_process';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({
  execFile: vi.fn(),
  spawn: vi.fn(),
}));

import {
  encodeLaunch,
  forgetUnit,
  inspectUnit,
  parseRunnerProbe,
  parseUnit,
  probeRunner,
  startUnit,
  stopUnit,
} from './systemd';

const SUDO_PATH = '/usr/bin/sudo';
const CONTROL_PATH = '/usr/local/libexec/servermon-script-control';

type ExecFileCallback = (error: Error | null, result?: { stdout: string; stderr: string }) => void;

function mockExecFileStdout(stdout: string) {
  vi.mocked(execFile).mockImplementation(((
    _file: string,
    _args: readonly string[],
    _options: unknown,
    callback: ExecFileCallback
  ) => {
    callback(null, { stdout, stderr: '' });
  }) as unknown as typeof execFile);
}

function mockExecFileError(error: Error) {
  vi.mocked(execFile).mockImplementation(((
    _file: string,
    _args: readonly string[],
    _options: unknown,
    callback: ExecFileCallback
  ) => {
    callback(error);
  }) as unknown as typeof execFile);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('encodeLaunch', () => {
  const basePayload = {
    cwd: '/srv/app',
    args: ['--dry-run', 'target'],
    source: 'echo hello',
  };

  it('encodes protocol 1 payloads without language or environment fields', () => {
    const encoded = encodeLaunch(
      {
        ...basePayload,
        language: 'python',
        env: [{ key: 'MODE', value: 'test' }],
      },
      1
    );

    expect(encoded).toBe(['/srv/app', '2', '--dry-run', 'target', 'echo hello'].join('\0'));
  });

  it('defaults to protocol 2 with bash and empty env', () => {
    expect(encodeLaunch(basePayload)).toBe(
      ['script-runner-v2', 'bash', '/srv/app', '2', '--dry-run', 'target', '0', 'echo hello'].join(
        '\0'
      )
    );
  });

  it('encodes protocol 2 payloads with explicit language and env pairs', () => {
    const encoded = encodeLaunch({
      ...basePayload,
      language: 'node',
      env: [
        { key: 'FOO', value: 'bar' },
        { key: 'EMPTY', value: '' },
      ],
    });

    expect(encoded).toBe(
      [
        'script-runner-v2',
        'node',
        '/srv/app',
        '2',
        '--dry-run',
        'target',
        '2',
        'FOO',
        'bar',
        'EMPTY',
        '',
        'echo hello',
      ].join('\0')
    );
  });

  it('encodes protocol 3 payloads with a selected Python environment', () => {
    const encoded = encodeLaunch(
      {
        ...basePayload,
        language: 'python',
        pythonEnvironment: {
          environmentId: 'env-1',
          revisionId: 'rev-2',
          name: 'analytics',
          pythonVersion: '3.12',
        },
      },
      3
    );

    expect(encoded).toBe(
      [
        'script-runner-v3',
        'python',
        'env-1',
        'rev-2',
        '/srv/app',
        '2',
        '--dry-run',
        'target',
        '0',
        'echo hello',
      ].join('\0')
    );
  });

  it('encodes protocol 4 payloads with attachments and empty Python placeholders', () => {
    const encoded = encodeLaunch(
      {
        ...basePayload,
        language: 'bash',
        attachments: [{ name: 'input.txt', content: 'aGVsbG8=' }],
      },
      4
    );

    expect(encoded).toBe(
      [
        'script-runner-v4',
        'bash',
        '',
        '',
        '/srv/app',
        '2',
        '--dry-run',
        'target',
        '0',
        '1',
        'input.txt',
        'aGVsbG8=',
        'echo hello',
      ].join('\0')
    );
  });

  it('encodes protocol 4 payloads with both Python environment and attachments', () => {
    const encoded = encodeLaunch(
      {
        ...basePayload,
        language: 'python',
        pythonEnvironment: {
          environmentId: 'env-a',
          revisionId: 'rev-b',
          name: 'etl',
          pythonVersion: '3.11',
        },
        env: [{ key: 'DEBUG', value: '1' }],
        attachments: [
          { name: 'a.txt', content: 'MQ==' },
          { name: 'b.txt', content: 'Mg==' },
        ],
      },
      4
    );

    expect(encoded).toBe(
      [
        'script-runner-v4',
        'python',
        'env-a',
        'rev-b',
        '/srv/app',
        '2',
        '--dry-run',
        'target',
        '1',
        'DEBUG',
        '1',
        '2',
        'a.txt',
        'MQ==',
        'b.txt',
        'Mg==',
        'echo hello',
      ].join('\0')
    );
  });

  it('rejects Python environments on older protocols or non-Python languages', () => {
    const pythonEnvironment = {
      environmentId: 'env-1',
      revisionId: 'rev-1',
      name: 'worker',
      pythonVersion: '3.12',
    };

    expect(() =>
      encodeLaunch({ ...basePayload, language: 'python', pythonEnvironment }, 2)
    ).toThrow('This launcher does not support the selected Python environment.');

    expect(() => encodeLaunch({ ...basePayload, language: 'bash', pythonEnvironment }, 3)).toThrow(
      'This launcher does not support the selected Python environment.'
    );
  });

  it('rejects attachments when protocol is below 4', () => {
    expect(() =>
      encodeLaunch(
        {
          ...basePayload,
          attachments: [{ name: 'data.bin', content: 'AA==' }],
        },
        3
      )
    ).toThrow('This launcher does not support attachments.');
  });
});

describe('parseRunnerProbe', () => {
  it('falls back to protocol 1 and bash for legacy or empty probe output', () => {
    expect(parseRunnerProbe('255.1-1\n')).toEqual({ protocol: 1, runtimes: ['bash'] });
    expect(parseRunnerProbe('')).toEqual({ protocol: 1, runtimes: ['bash'] });
  });

  it('parses protocol 2 capabilities with CRLF endings and canonical runtime order', () => {
    expect(parseRunnerProbe('script-runner-v2\r\nnode\r\nunknown\r\nbash\r\n')).toEqual({
      protocol: 2,
      runtimes: ['bash', 'node'],
    });
  });

  it('detects protocol 3 for python-environments-v1', () => {
    expect(parseRunnerProbe('script-runner-v2\nbash\npython\npython-environments-v1\n')).toEqual({
      protocol: 3,
      runtimes: ['bash', 'python'],
    });
  });

  it('detects protocol 4 for attachments-v1 even when python-environments-v1 is also present', () => {
    expect(
      parseRunnerProbe(
        'script-runner-v2\nnode\npython\nbash\npython-environments-v1\nattachments-v1\n'
      )
    ).toEqual({
      protocol: 4,
      runtimes: ['bash', 'python', 'node'],
    });
  });
});

describe('parseUnit', () => {
  it('reports missing units when LoadState is not-found', () => {
    expect(
      parseUnit('LoadState=not-found\nActiveState=inactive\nResult=success\nExecMainCode=0\n')
    ).toEqual({
      state: 'missing',
      result: 'success',
      exitCode: null,
      signal: null,
    });
  });

  it('parses normal exit codes when ExecMainCode is 1', () => {
    expect(
      parseUnit(
        'LoadState=loaded\nActiveState=failed\nResult=exit-code\nExecMainCode=1\nExecMainStatus=2\n'
      )
    ).toEqual({
      state: 'failed',
      result: 'exit-code',
      exitCode: 2,
      signal: null,
    });

    expect(
      parseUnit(
        'LoadState=loaded\nActiveState=inactive\nResult=success\nExecMainCode=1\nExecMainStatus=0\n'
      )
    ).toEqual({
      state: 'inactive',
      result: 'success',
      exitCode: 0,
      signal: null,
    });
  });

  it('parses signal termination for ExecMainCode 2 and 3', () => {
    expect(
      parseUnit(
        'LoadState=loaded\nActiveState=failed\nResult=signal\nExecMainCode=2\nExecMainStatus=15\n'
      )
    ).toEqual({
      state: 'failed',
      result: 'signal',
      exitCode: null,
      signal: 15,
    });

    expect(
      parseUnit(
        'LoadState=loaded\nActiveState=failed\nResult=core-dump\nExecMainCode=3\nExecMainStatus=9\n'
      )
    ).toEqual({
      state: 'failed',
      result: 'core-dump',
      exitCode: null,
      signal: 9,
    });
  });

  it('returns null exitCode and signal for non-integer status values and preserves equals signs', () => {
    expect(
      parseUnit(
        'LoadState=loaded\nActiveState=active\nResult=a=b\nExecMainCode=1\nExecMainStatus=not-a-number\n'
      )
    ).toEqual({
      state: 'active',
      result: 'a=b',
      exitCode: null,
      signal: null,
    });

    expect(
      parseUnit(
        'LoadState=loaded\nActiveState=active\nResult=running\nExecMainCode=2\nExecMainStatus=1.5\n'
      )
    ).toEqual({
      state: 'active',
      result: 'running',
      exitCode: null,
      signal: null,
    });
  });
});

describe('control wrappers', () => {
  it('spawns sudo control script for startUnit with piped stdio', () => {
    const fakeChild = { pid: 1234 };
    vi.mocked(spawn).mockReturnValue(fakeChild as unknown as ReturnType<typeof spawn>);

    const child = startUnit('run-123', 60);

    expect(child).toBe(fakeChild);
    expect(spawn).toHaveBeenCalledWith(SUDO_PATH, ['-n', CONTROL_PATH, 'start', 'run-123', '60'], {
      stdio: 'pipe',
    });
  });

  it('probes runner capabilities via execFile with a 15s timeout', async () => {
    mockExecFileStdout('script-runner-v2\nbash\npython\nattachments-v1\n');

    await expect(probeRunner()).resolves.toEqual({
      protocol: 4,
      runtimes: ['bash', 'python'],
    });
    expect(execFile).toHaveBeenCalledWith(
      SUDO_PATH,
      ['-n', CONTROL_PATH, 'probe'],
      { timeout: 15_000 },
      expect.any(Function)
    );
  });

  it('inspects a unit via execFile and parses its properties', async () => {
    mockExecFileStdout(
      'LoadState=loaded\nActiveState=inactive\nResult=success\nExecMainCode=1\nExecMainStatus=0\n'
    );

    await expect(inspectUnit('run-456')).resolves.toEqual({
      state: 'inactive',
      result: 'success',
      exitCode: 0,
      signal: null,
    });
    expect(execFile).toHaveBeenCalledWith(
      SUDO_PATH,
      ['-n', CONTROL_PATH, 'inspect', 'run-456'],
      { timeout: 15_000 },
      expect.any(Function)
    );
  });

  it('forwards stopUnit and forgetUnit stdout and propagates errors', async () => {
    mockExecFileStdout('stopped\n');
    await expect(stopUnit('run-789')).resolves.toBe('stopped\n');
    expect(execFile).toHaveBeenCalledWith(
      SUDO_PATH,
      ['-n', CONTROL_PATH, 'stop', 'run-789'],
      { timeout: 15_000 },
      expect.any(Function)
    );

    mockExecFileStdout('forgotten\n');
    await expect(forgetUnit('run-789')).resolves.toBe('forgotten\n');
    expect(execFile).toHaveBeenCalledWith(
      SUDO_PATH,
      ['-n', CONTROL_PATH, 'forget', 'run-789'],
      { timeout: 15_000 },
      expect.any(Function)
    );

    mockExecFileError(new Error('sudo failed'));
    await expect(stopUnit('run-789')).rejects.toThrow('sudo failed');
  });
});
