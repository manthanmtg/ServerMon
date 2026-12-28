/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { parseCliArguments } from './arguments';
import { escapeMultilineText } from './terminal';
import { invokeServermonUpdates, renderUpdatesHuman } from './servermon-updates';

const mockCliRequest = vi.fn();
const mockResolveCredentials = vi.fn();

vi.mock('./client', () => ({
  cliRequest: (...args: unknown[]) => mockCliRequest(...args),
}));

vi.mock('./contexts', () => ({
  defaultContext: 'default',
  resolveCredentials: (...args: unknown[]) => mockResolveCredentials(...args),
}));

describe('servermon updates CLI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveCredentials.mockResolvedValue({
      server: 'https://servermon.example.com',
      token: 'servermon_pat_test',
      source: 'context',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('provides offline help for updates and nested schedule commands', () => {
    const rootHelp = parseCliArguments(['updates', '--help']);
    expect('help' in rootHelp && rootHelp.help).toContain('start [options] <target>');
    expect('help' in rootHelp && rootHelp.help).toContain('--context prod');

    const startHelp = parseCliArguments(['updates', 'start', '--help']);
    expect('help' in startHelp && startHelp.help).toContain('updates start app --yes');
    expect('help' in startHelp && startHelp.help).toContain('updates start agent --yes');

    const scheduleHelp = parseCliArguments(['updates', 'schedule', '--help']);
    expect('help' in scheduleHelp && scheduleHelp.help).toContain('set [options] <target>');
    expect('help' in scheduleHelp && scheduleHelp.help).toContain(
      'updates schedule set app --time 03:00 --timezone Asia/Kolkata --yes'
    );
    expect(() => parseCliArguments(['updates', 'schedule', 'set'])).toThrow(
      'servermon updates schedule set --help'
    );
    expect(mockCliRequest).not.toHaveBeenCalled();
  });

  it('rejects unknown targets with fuzzy suggestions, missing confirmation, and invalid timeouts locally with zero requests', async () => {
    const servermonTarget = parseCliArguments([
      '--context',
      'prod',
      'updates',
      'start',
      'servermon',
      '--yes',
    ]);
    if ('help' in servermonTarget) throw new Error('Expected args');
    await expect(invokeServermonUpdates(servermonTarget, true)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('Did you mean "app"?'),
      fields: ['servermon --context prod updates start app --yes'],
    });

    const typoTarget = parseCliArguments(['updates', 'status', 'agnt']);
    if ('help' in typoTarget) throw new Error('Expected args');
    await expect(invokeServermonUpdates(typoTarget, true)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('Did you mean "agent"?'),
      fields: ['servermon updates status agent'],
    });

    const badTarget = parseCliArguments(['updates', 'start', 'db', '--yes']);
    if ('help' in badTarget) throw new Error('Expected args');
    await expect(invokeServermonUpdates(badTarget, true)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      fields: ['servermon updates start app --yes', 'servermon updates start agent --yes'],
    });

    const missingConfirm = parseCliArguments(['--context', 'prod', 'updates', 'start', 'app']);
    if ('help' in missingConfirm) throw new Error('Expected args');
    await expect(invokeServermonUpdates(missingConfirm, true)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      fields: ['servermon --context prod updates start app --yes'],
    });

    const missingScheduleSetConfirm = parseCliArguments([
      'updates',
      'schedule',
      'set',
      'app',
      '--time',
      '03:00',
      '--timezone',
      'UTC',
    ]);
    if ('help' in missingScheduleSetConfirm) throw new Error('Expected args');
    await expect(invokeServermonUpdates(missingScheduleSetConfirm, true)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      fields: ['servermon updates schedule set app --time 03:00 --timezone UTC --yes'],
    });

    const missingScheduleDisableConfirm = parseCliArguments([
      'updates',
      'schedule',
      'disable',
      'agent',
    ]);
    if ('help' in missingScheduleDisableConfirm) throw new Error('Expected args');
    await expect(invokeServermonUpdates(missingScheduleDisableConfirm, true)).rejects.toMatchObject(
      {
        code: 'INVALID_INPUT',
        fields: ['servermon updates schedule disable agent --yes'],
      }
    );

    const badTimeout = parseCliArguments([
      'updates',
      'wait',
      '11111111-1111-4111-8111-111111111111',
      '--timeout',
      '9999',
    ]);
    if ('help' in badTimeout) throw new Error('Expected args');
    await expect(invokeServermonUpdates(badTimeout, true)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });

    const offsetTimezone = parseCliArguments([
      'updates',
      'schedule',
      'set',
      'app',
      '--time',
      '03:00',
      '--timezone',
      '+05:30',
      '--yes',
    ]);
    if ('help' in offsetTimezone) throw new Error('Expected args');
    await expect(invokeServermonUpdates(offsetTimezone, true)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('Use a named IANA timezone'),
    });

    expect(mockCliRequest).not.toHaveBeenCalled();
  });

  it('sends one start POST and prints show/wait guidance on transport loss', async () => {
    const { CliError } = await import('../lib/cli/contract');
    mockCliRequest.mockRejectedValueOnce(new CliError('TRANSPORT_ERROR', 'Connection reset'));

    const args = parseCliArguments(['--context', 'prod', 'updates', 'start', 'app', '--yes']);
    if ('help' in args) throw new Error('Expected args');

    await expect(invokeServermonUpdates(args, false)).rejects.toMatchObject({
      code: 'TRANSPORT_ERROR',
      fields: [
        expect.stringContaining('servermon --context prod updates show '),
        expect.stringContaining('servermon --context prod updates wait '),
      ],
    });
    expect(mockCliRequest).toHaveBeenCalledTimes(1);
  });

  it('escapes terminal control characters in logs while preserving newlines', () => {
    const raw = 'line1\x1b[31mred\x1b[0m\r\nline2\rline3\x07\n';
    const escaped = escapeMultilineText(raw);
    expect(escaped).not.toContain('\x1b');
    expect(escaped).not.toContain('\r');
    expect(escaped).not.toContain('\x07');
    expect(escaped).toContain('line1 [31mred [0m\nline2 line3 \n');
  });

  it('renders narrow-width status and unverified completed runs clearly', () => {
    const args = parseCliArguments(['updates', 'status']);
    if ('help' in args) throw new Error('Expected args');
    const output = renderUpdatesHuman(
      args,
      [
        {
          target: 'servermon',
          ready: true,
          installed: true,
          state: 'ready',
          reason: null,
          installMode: 'source',
          versionTarget: null,
          schedule: {
            target: 'servermon',
            enabled: true,
            time: '03:00',
            timezone: 'UTC',
            nextRunAt: '2026-01-02T03:00:00.000Z',
            lastRunStatus: null,
            lastRunAt: null,
          },
          latestRun: {
            runId: '1712345678901',
            target: 'servermon',
            trigger: 'manual',
            status: 'completed',
            startedAt: '2026-01-01T03:00:00.000Z',
            finishedAt: '2026-01-01T03:01:00.000Z',
            exitCode: null,
          },
        },
      ],
      40
    );
    expect(output).toContain('ServerMon app');
    expect(output).toContain('Ready');
    expect(output).toContain('Completed (unverified)');
  });

  it('formats history triggers, failed exit codes, schedule statuses, and empty/truncated logs cleanly', () => {
    const historyArgs = parseCliArguments(['updates', 'history']);
    if ('help' in historyArgs) throw new Error('Expected args');
    const historyOutput = renderUpdatesHuman(
      historyArgs,
      [
        {
          runId: '1712345678902',
          target: 'agent',
          trigger: 'scheduled',
          status: 'failed',
          startedAt: '2026-01-01T03:00:00.000Z',
          finishedAt: '2026-01-01T03:01:00.000Z',
          exitCode: 2,
        },
        {
          runId: '1712345678904',
          target: 'servermon',
          trigger: 'manual',
          status: 'skipped',
          startedAt: '2026-01-01T04:00:00.000Z',
          finishedAt: '2026-01-01T04:00:05.000Z',
          exitCode: 3,
        },
      ],
      40
    );
    expect(historyOutput).toContain('Scheduled');
    expect(historyOutput).toContain('Failed (exit 2)');
    expect(historyOutput).toContain('Skipped (exit 3)');

    const showArgs = parseCliArguments(['updates', 'show', '1712345678902']);
    if ('help' in showArgs) throw new Error('Expected args');
    const showOutput = renderUpdatesHuman(
      showArgs,
      {
        runId: '1712345678902',
        target: 'agent',
        trigger: 'manual',
        status: 'failed',
        startedAt: '2026-01-01T03:00:00.000Z',
        finishedAt: '2026-01-01T03:01:00.000Z',
        exitCode: 2,
      },
      60
    );
    expect(showOutput).toContain('Manual');

    const scheduleArgs = parseCliArguments(['updates', 'schedule', 'show']);
    if ('help' in scheduleArgs) throw new Error('Expected args');
    const scheduleOutput = renderUpdatesHuman(
      scheduleArgs,
      [
        {
          target: 'servermon',
          enabled: true,
          time: '03:00',
          timezone: 'UTC',
          nextRunAt: '2026-01-02T03:00:00.000Z',
          lastRunStatus: 'unknown',
          lastRunAt: '2026-01-01T03:00:00.000Z',
        },
      ],
      240
    );
    expect(scheduleOutput).toContain('Outcome unknown (2026-01-01T03:00:00.000Z)');

    const logsArgs = parseCliArguments(['updates', 'logs', '1712345678902']);
    if ('help' in logsArgs) throw new Error('Expected args');
    expect(
      renderUpdatesHuman(logsArgs, {
        runId: '1712345678902',
        status: 'running',
        output: '',
        truncated: false,
      })
    ).toBe('(no log output)\n');
    expect(
      renderUpdatesHuman(logsArgs, {
        runId: '1712345678902',
        status: 'completed',
        output: 'line1\n',
        truncated: true,
      })
    ).toBe('line1\n... [truncated]\n');
  });

  it('retries transient transport errors during wait and exits non-zero on failure', async () => {
    const { CliError } = await import('../lib/cli/contract');
    const runId = '77777777-7777-4777-8777-777777777777';
    mockCliRequest
      .mockResolvedValueOnce({
        success: true,
        data: {
          runId,
          target: 'servermon',
          trigger: 'manual',
          status: 'running',
          startedAt: '2026-01-01T00:00:00.000Z',
          finishedAt: null,
          exitCode: null,
        },
        meta: { apiVersion: 1, requestId: 'r1' },
      })
      .mockRejectedValueOnce(new CliError('TRANSPORT_ERROR', 'Restarting'))
      .mockResolvedValueOnce({
        success: true,
        data: {
          runId,
          target: 'servermon',
          trigger: 'manual',
          status: 'completed',
          startedAt: '2026-01-01T00:00:00.000Z',
          finishedAt: '2026-01-01T00:01:00.000Z',
          exitCode: 0,
        },
        meta: { apiVersion: 1, requestId: 'r2' },
      });

    const args = parseCliArguments(['updates', 'wait', runId, '--timeout', '30']);
    if ('help' in args) throw new Error('Expected args');
    const result = await invokeServermonUpdates(args, true);
    expect(result.data).toMatchObject({ runId, status: 'completed', exitCode: 0 });
    expect(mockCliRequest).toHaveBeenCalledTimes(3);
  });

  it('renders run servermon.updates resource actions with human formatting instead of raw JSON', () => {
    const statusArgs = parseCliArguments(['run', 'servermon.updates', 'status']);
    if ('help' in statusArgs) throw new Error('Expected args');
    const statusOutput = renderUpdatesHuman(
      statusArgs,
      [
        {
          target: 'servermon',
          ready: true,
          installed: true,
          state: 'ready',
          reason: null,
          installMode: 'source',
          versionTarget: null,
          schedule: {
            target: 'servermon',
            enabled: false,
            time: '03:00',
            timezone: 'UTC',
            nextRunAt: null,
            lastRunStatus: null,
            lastRunAt: null,
          },
          latestRun: null,
        },
      ],
      100
    );
    expect(statusOutput).toContain('ServerMon app');
    expect(statusOutput).toContain('Disabled');
    expect(statusOutput).not.toContain('"target"');

    const startArgs = parseCliArguments(['run', 'servermon.updates', 'start']);
    if ('help' in startArgs) throw new Error('Expected args');
    const startOutput = renderUpdatesHuman(
      startArgs,
      {
        runId: '1712345678903',
        target: 'agent',
        status: 'running',
        startedAt: '2026-01-01T03:00:00.000Z',
      },
      100
    );
    expect(startOutput).toContain('Local agent');
    expect(startOutput).toContain('Running');
    expect(startOutput).not.toContain('waitCommand');

    const scheduleShowArgs = parseCliArguments(['run', 'servermon.updates', 'schedule-show']);
    if ('help' in scheduleShowArgs) throw new Error('Expected args');
    const scheduleShowOutput = renderUpdatesHuman(
      scheduleShowArgs,
      [
        {
          target: 'servermon',
          enabled: true,
          time: '03:00',
          timezone: 'UTC',
          nextRunAt: '2026-01-02T03:00:00.000Z',
          lastRunStatus: 'completed',
          lastRunAt: '2026-01-01T03:00:00.000Z',
        },
      ],
      120
    );
    expect(scheduleShowOutput).toContain('Enabled');
    expect(scheduleShowOutput).toContain('Completed (2026-01-01T03:00:00.000Z)');

    const scheduleDisableArgs = parseCliArguments(['run', 'servermon.updates', 'schedule-disable']);
    if ('help' in scheduleDisableArgs) throw new Error('Expected args');
    const scheduleDisableOutput = renderUpdatesHuman(
      scheduleDisableArgs,
      {
        target: 'agent',
        enabled: false,
        time: '04:00',
        timezone: 'UTC',
        nextRunAt: null,
        lastRunStatus: null,
        lastRunAt: null,
      },
      120
    );
    expect(scheduleDisableOutput).toContain('Local agent');
    expect(scheduleDisableOutput).toContain('Disabled');
  });

  it('includes examples in updates subcommand --help output', () => {
    for (const argv of [
      ['updates', 'status', '--help'],
      ['updates', 'history', '--help'],
      ['updates', 'show', '--help'],
      ['updates', 'wait', '--help'],
      ['updates', 'logs', '--help'],
      ['updates', 'schedule', 'show', '--help'],
      ['updates', 'schedule', 'set', '--help'],
      ['updates', 'schedule', 'disable', '--help'],
    ]) {
      const parsed = parseCliArguments(argv);
      expect('help' in parsed && parsed.help).toContain('Examples:');
    }

    const setHelp = parseCliArguments(['updates', 'schedule', 'set', '--help']);
    expect('help' in setHelp && setHelp.help).toContain('--time 03:00 --timezone Asia/Kolkata');

    const disableHelp = parseCliArguments(['updates', 'schedule', 'disable', '--help']);
    expect('help' in disableHelp && disableHelp.help).toContain('updates schedule disable agent');
  });
});
