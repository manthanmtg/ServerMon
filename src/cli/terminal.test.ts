import { describe, expect, it } from 'vitest';
import {
  renderAppDetailHuman,
  renderAppListHuman,
  renderAppOperationHuman,
  renderAuthStatusHuman,
  renderCronJobHuman,
  renderCronMutationHuman,
  renderCronRunsHuman,
  renderCronRunStatusHuman,
  renderCronsSnapshotHuman,
  renderDatabaseBackupsListHuman,
  renderDatabaseDetailHuman,
  renderDatabaseEndpointsListHuman,
  renderDatabaseJobHuman,
  renderDatabaseListHuman,
  renderEndpointDeleteHuman,
  renderEndpointLogsHuman,
  renderEndpointOutputHuman,
  renderEndpointSummaryHuman,
  renderPythonEnvironmentDetailHuman,
  renderPythonEnvironmentsListHuman,
  renderResult,
  renderScriptDetailHuman,
  renderScriptListHuman,
  renderScriptMutationHuman,
  renderScriptRunDetailHuman,
  renderScriptRunLaunchHuman,
  renderScriptRunListHuman,
  renderScriptRunOutputHuman,
  renderScriptRunStopHuman,
  renderScriptRunnerStatusHuman,
  renderScriptScheduleDeleteHuman,
  renderScriptScheduleHuman,
  renderSystemRebootHuman,
} from './terminal';

describe('CLI table rendering', () => {
  it('renders bordered tables and strips control characters from remote data', () => {
    const result = renderResult([{ node: '主要ノード', state: '\u001b[2Jonline' }], 60);
    expect(result).toContain('┌');
    expect(result).toContain('主要ノード');
    expect(result).toContain('online');
    expect(result).not.toContain('\u001b');
  });

  it('wraps long cells and uses field tables for wide rows in narrow terminals', () => {
    const rows = [
      {
        name: 'nightly-check',
        reason: 'Some longer text for a narrow console',
        status: 'running',
        id: 'abcd',
      },
    ];
    const result = renderResult(rows, 36);
    expect(result).toContain('FIELD');
    expect(result).toContain('nightly-check');
    expect(result).toContain('narrow console');
    expect(result.split('\n').every((line) => line.length <= 36)).toBe(true);
  });

  it('formats auth status cleanly without raw JSON permission arrays', () => {
    const saved = renderAuthStatusHuman(
      {
        scope: 'read write',
        permissions: ['read', 'write'],
        tokenName: 'deploy-key',
        expiresAt: '2027-01-01T00:00:00.000Z',
        context: 'prod',
        server: 'https://servermon.example.com',
        source: 'context',
      },
      90
    );
    expect(saved).toContain('prod');
    expect(saved).toContain('deploy-key');
    expect(saved).toContain('read, write');
    expect(saved).not.toContain('["read"');
    expect(saved).not.toContain('scope');

    const env = renderAuthStatusHuman(
      {
        scope: 'read',
        permissions: ['read'],
        expiresAt: '2027-01-01T00:00:00.000Z',
        context: null,
        server: 'https://servermon.example.com',
        source: 'environment',
      },
      90
    );
    expect(env).toContain('Environment');
    expect(env).toContain('Environment token');
    expect(env).toContain('read');

    const fallback = renderAuthStatusHuman({ custom: 'value' }, 80);
    expect(fallback).toContain('custom');
  });

  it('formats script-runner status with readable worker states and runtime lists', () => {
    const online = renderScriptRunnerStatusHuman(
      { supported: true, online: true, runtimes: ['bash', 'python'] },
      80
    );
    expect(online).toContain('Online');
    expect(online).toContain('Yes');
    expect(online).toContain('bash, python');
    expect(online).not.toContain('["bash"');

    const offline = renderScriptRunnerStatusHuman(
      { supported: true, online: false, runtimes: [] },
      80
    );
    expect(offline).toContain('Offline');
    expect(offline).toContain('—');
    expect(offline).not.toContain('[]');

    const unavailable = renderScriptRunnerStatusHuman(
      { supported: false, online: false, runtimes: [] },
      80
    );
    expect(unavailable).toContain('Unavailable');
    expect(unavailable).toContain('No');
  });

  it('formats script-runner.scripts list, detail, and mutations cleanly across widths', () => {
    const scriptId = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const script = {
      id: scriptId,
      title: 'Nightly backup\u001b[31m',
      folder: null,
      language: 'python',
      updatedAt: '2026-12-27T12:34:56.789Z',
    };

    expect(renderScriptListHuman([], 100)).toBe('(no scripts)\n');

    const list = renderScriptListHuman([script], 100);
    expect(list).toContain(scriptId);
    expect(list).toContain('Nightly backup');
    expect(list).toContain('Python');
    expect(list).toContain('2026-12-27 12:34Z');
    expect(list).toContain('—');
    expect(list).not.toContain('\u001b');
    expect(list.split('\n').every((line) => line.length <= 100)).toBe(true);

    const narrowList = renderScriptListHuman([script], 60);
    expect(narrowList).toContain('FIELD');
    expect(narrowList).toContain('Nightly backup');
    expect(narrowList).toContain('Python');
    expect(narrowList.split('\n').every((line) => line.length <= 60)).toBe(true);

    const detail = renderScriptDetailHuman({ ...script, folder: 'Ops', language: 'node' }, 80);
    expect(detail).toContain(scriptId);
    expect(detail).toContain('Ops');
    expect(detail).toContain('Node.js');
    expect(detail).toContain('2026-12-27 12:34:56Z');
    expect(detail).not.toContain('2026-12-27T12:34:56.789Z');

    const updated = renderScriptMutationHuman({ id: scriptId, updated: true }, 80);
    expect(updated).toContain('Updated');
    expect(updated).not.toContain('true');
    expect(renderScriptMutationHuman({ id: scriptId, updated: false }, 80)).toContain('Unchanged');

    const deleted = renderScriptMutationHuman({ id: scriptId, deleted: true }, 80);
    expect(deleted).toContain('Deleted');
    expect(deleted).not.toContain('true');
    expect(renderScriptMutationHuman({ id: scriptId, deleted: false }, 80)).toContain('Unchanged');

    expect(renderScriptListHuman({ unexpected: true }, 80)).toContain('unexpected');
    expect(renderScriptDetailHuman({ unexpected: true }, 80)).toContain('unexpected');
    expect(renderScriptMutationHuman({ id: scriptId }, 80)).toContain(scriptId);
  });

  it('formats endpoint logs cleanly without raw JSON arrays and handles empty or narrow views', () => {
    const output = renderEndpointLogsHuman(
      {
        slug: 'billing-hook',
        total: 12,
        logs: [
          {
            id: 'log-1',
            method: 'POST',
            statusCode: 200,
            duration: 18,
            triggeredBy: 'webhook\u001b[31m',
            createdAt: '2026-12-14T08:00:00.000Z',
          },
          {
            id: 'log-2',
            method: 'GET',
            statusCode: 500,
            duration: null,
            triggeredBy: null,
            createdAt: '2026-12-14T07:55:00.000Z',
          },
        ],
      },
      120
    );
    expect(output).toContain('Endpoint: billing-hook (12 total)');
    expect(output).toContain('18ms');
    expect(output).toContain('2026-12-14 08:00:00Z');
    expect(output).toContain('—');
    expect(output).not.toContain('\u001b');
    expect(output).not.toContain('[{"id":');

    const narrow = renderEndpointLogsHuman(
      {
        slug: 'hook',
        total: 1,
        logs: [
          {
            id: 'log-1',
            method: 'POST',
            statusCode: 200,
            duration: 18,
            triggeredBy: '   ',
            createdAt: '2026-12-14T08:00:00.000Z',
          },
        ],
      },
      80
    );
    expect(narrow).toContain('FIELD');
    expect(narrow).toContain('—');
    expect(narrow.split('\n').every((line) => line.length <= 80)).toBe(true);

    const compact = renderEndpointLogsHuman(
      {
        slug: 'hook',
        total: 1,
        logs: [
          {
            id: 'log-1',
            method: 'POST',
            statusCode: 200,
            duration: 18,
            triggeredBy: 'manual',
            createdAt: '2026-12-14T08:00:00.000Z',
          },
        ],
      },
      36
    );
    expect(compact).toContain('FIELD');
    expect(compact.split('\n').every((line) => line.length <= 36)).toBe(true);

    const empty = renderEndpointLogsHuman({ slug: 'billing-hook', total: 0, logs: [] }, 80);
    expect(empty).toBe('Endpoint: billing-hook (0 total)\n(no executions)\n');

    const fallback = renderEndpointLogsHuman({ unexpected: true }, 80);
    expect(fallback).toContain('unexpected');
  });

  it('formats endpoint summaries, lists, and deletes with readable states', () => {
    const list = renderEndpointSummaryHuman(
      [
        {
          slug: 'billing-hook',
          name: 'Billing\u001b[31m Hook',
          method: 'POST',
          type: 'webhook',
          enabled: true,
          executionCount: 14,
          lastExecutedAt: '2026-12-21T12:00:00.000Z',
          lastStatus: 200,
        },
        {
          slug: 'nightly-job',
          name: 'Nightly Job',
          method: 'GET',
          type: 'script',
          enabled: false,
          executionCount: 0,
          lastExecutedAt: null,
          lastStatus: null,
        },
      ],
      120
    );
    expect(list).toContain('Webhook');
    expect(list).toContain('Enabled');
    expect(list).toContain('2026-12-21 12:00:00Z');
    expect(list).toContain('Script');
    expect(list).toContain('Disabled');
    expect(list).toContain('—');
    expect(list).not.toContain('true');
    expect(list).not.toContain('false');
    expect(list).not.toContain('\u001b');

    expect(renderEndpointSummaryHuman([], 80)).toBe('(no results)\n');

    const narrowList = renderEndpointSummaryHuman(
      [
        {
          slug: 'billing-hook',
          name: 'Billing Hook',
          method: 'POST',
          type: 'webhook',
          enabled: true,
          executionCount: 14,
          lastExecutedAt: '2026-12-21T12:00:00.000Z',
          lastStatus: 200,
        },
      ],
      100
    );
    expect(narrowList).toContain('FIELD');
    expect(narrowList).toContain('Webhook');
    expect(narrowList).toContain('Enabled');
    expect(narrowList.split('\n').every((line) => line.length <= 100)).toBe(true);

    const single = renderEndpointSummaryHuman(
      {
        slug: 'billing-hook',
        name: 'Billing Hook',
        method: 'POST',
        type: 'logic',
        enabled: true,
        executionCount: 3,
        lastExecutedAt: null,
        lastStatus: null,
      },
      36
    );
    expect(single).toContain('FIELD');
    expect(single).toContain('Logic');
    expect(single).toContain('Enabled');
    expect(single.split('\n').every((line) => line.length <= 36)).toBe(true);

    expect(renderEndpointDeleteHuman({ slug: 'billing-hook', deleted: true }, 80)).toContain(
      'Deleted'
    );
    expect(renderEndpointDeleteHuman({ slug: 'billing-hook', deleted: false }, 80)).toContain(
      'Unchanged'
    );
  });

  it('formats endpoint execution output with metadata and multiline sanitized sections', () => {
    const output = renderEndpointOutputHuman(
      {
        id: 'a1b2c3d4e5f6a1b2c3d4e5f6',
        slug: 'billing-hook',
        method: 'POST',
        statusCode: 500,
        duration: 42,
        triggeredBy: 'external',
        createdAt: '2026-12-21T12:00:00.000Z',
        error: 'Exit code 1',
        stdout: 'line one\nline two\u001b[31m',
        stderr: 'boom',
        requestBody: null,
        responseBody: '{"ok":false}',
      },
      100
    );
    expect(output).toContain('42ms');
    expect(output).toContain('external');
    expect(output).toContain('2026-12-21 12:00:00Z');
    expect(output).toContain('\nError:\nExit code 1\n');
    expect(output).toContain('\nStdout:\nline one\nline two');
    expect(output).toContain('\nStderr:\nboom\n');
    expect(output).toContain('\nResponse body:\n{"ok":false}\n');
    expect(output).not.toContain('Request body:');
    expect(output).not.toContain('\u001b');

    const emptyOutput = renderEndpointOutputHuman(
      {
        id: 'a1b2c3d4e5f6a1b2c3d4e5f6',
        slug: 'billing-hook',
        method: 'GET',
        statusCode: 204,
        duration: 5,
        triggeredBy: '   ',
        createdAt: '2026-12-21T12:00:00.000Z',
        error: null,
        stdout: '',
        stderr: null,
        requestBody: null,
        responseBody: null,
      },
      100
    );
    expect(emptyOutput).toContain('2026-12-21 12:00:00Z');
    expect(emptyOutput).toContain('—');
    expect(emptyOutput.endsWith('(no output)\n')).toBe(true);

    const fallback = renderEndpointOutputHuman({ unexpected: true }, 80);
    expect(fallback).toContain('unexpected');
  });

  it('formats queued script runs cleanly without raw JSON blobs', () => {
    const basic = renderScriptRunLaunchHuman(
      {
        run: {
          id: 'run-1',
          scriptId: 'script-1',
          title: 'Nightly backup',
          language: 'bash',
          cwd: '/srv/scripts',
          args: [],
          timeoutSeconds: 300,
          status: 'queued',
          requestedBy: 'cli:ops-token',
          createdAt: '2026-12-14T13:40:00.000Z',
        },
      },
      100
    );
    expect(basic).toContain('run-1');
    expect(basic).toContain('script-1');
    expect(basic).toContain('Queued');
    expect(basic).toContain('Bash');
    expect(basic).toContain('300s');
    expect(basic).toContain('2026-12-14 13:40:00Z');
    expect(basic).toContain('—');
    expect(basic).not.toContain('{"id":');
    expect(basic).not.toContain('[]');

    const pythonNarrow = renderScriptRunLaunchHuman(
      {
        run: {
          id: 'run-2',
          scriptId: null,
          title: 'Sync\u001b[31m job',
          language: 'python',
          cwd: '/opt/jobs',
          attachmentCount: 2,
          args: ['--dry-run', '--verbose'],
          timeoutSeconds: 120,
          status: 'timed_out',
          pythonEnvironment: {
            environmentId: 'env-1',
            revisionId: 'rev-1',
            name: 'ml-env',
            pythonVersion: '3.12',
          },
          requestedBy: 'cli:ops',
          createdAt: '2026-12-14T13:41:00.000Z',
        },
      },
      36
    );
    expect(pythonNarrow).toContain('FIELD');
    expect(pythonNarrow).toContain('Python');
    expect(pythonNarrow).toContain('Timed out');
    expect(pythonNarrow).toContain('--dry-run --verbose');
    expect(pythonNarrow).toContain('ml-env (3.12)');
    expect(pythonNarrow).toContain('attachment');
    expect(pythonNarrow).toContain('2');
    expect(pythonNarrow).not.toContain('\u001b');
    expect(pythonNarrow).not.toContain('{"environmentId":');
    expect(pythonNarrow.split('\n').every((line) => line.length <= 36)).toBe(true);

    const fallback = renderScriptRunLaunchHuman({ unexpected: true }, 80);
    expect(fallback).toContain('unexpected');
  });

  it('formats app lists cleanly across wide and narrow terminals', () => {
    expect(renderAppListHuman([], 100)).toBe('(no apps)\n');
    const apps = [
      {
        slug: 'web',
        name: 'Storefront\u001b[31m',
        status: 'running',
        domain: 'web.example.com',
        port: 3000,
        tlsEnabled: true,
        sourceType: 'git',
        lastDeployedAt: '2026-12-08T10:16:00.000Z',
      },
      {
        slug: 'worker',
        name: 'Worker',
        status: 'stopped',
        domain: 'worker.example.com',
        port: 3001,
        tlsEnabled: false,
        sourceType: 'local',
        lastDeployedAt: null,
      },
    ];
    const wide = renderAppListHuman(apps, 140);
    expect(wide).toContain('SLUG');
    expect(wide).toContain('Storefront');
    expect(wide).toContain('Running');
    expect(wide).toContain('Enabled');
    expect(wide).toContain('Git');
    expect(wide).toContain('2026-12-08 10:16:00Z');
    expect(wide).toContain('Stopped');
    expect(wide).toContain('Disabled');
    expect(wide).toContain('Local');
    expect(wide).not.toContain('\u001b');
    expect(wide).not.toContain('2026-12-08T10:16:00.000Z');

    const narrow = renderAppListHuman(apps, 80);
    expect(narrow).toContain('FIELD');
    expect(narrow).toContain('Running');
    expect(narrow).toContain('2026-12-08 10:16:00Z');
    expect(narrow).not.toContain('\u001b');

    const fallback = renderAppListHuman({ unexpected: true }, 80);
    expect(fallback).toContain('unexpected');
  });

  it('formats app details and release history cleanly without raw JSON arrays', () => {
    const output = renderAppDetailHuman(
      {
        slug: 'web',
        name: 'Storefront\u001b[31m',
        status: 'running',
        domain: 'web.example.com',
        port: 3000,
        tlsEnabled: true,
        sourceType: 'git',
        lastDeployedAt: '2026-12-08T10:16:00.000Z',
        currentReleaseId: '20261208-101500-ccc111',
        releases: [
          {
            id: '20261208-101500-ccc111',
            status: 'active',
            createdAt: '2026-12-08T10:15:00.000Z',
            activatedAt: '2026-12-08T10:16:00.000Z',
          },
          {
            id: '20261207-090000-bbb222',
            status: 'superseded',
            createdAt: '2026-12-07T09:00:00.000Z',
            activatedAt: null,
          },
        ],
      },
      100
    );
    expect(output).toContain('Running');
    expect(output).toContain('Enabled');
    expect(output).toContain('Git');
    expect(output).toContain('2026-12-08 10:16:00Z');
    expect(output).toContain('2026-12-08 10:15:00Z');
    expect(output).toContain('2026-12-07 09:00:00Z');
    expect(output).not.toContain('2026-12-08T10:16:00.000Z');
    expect(output).toContain('Releases (2):');
    expect(output).toContain('20261208-101500-ccc111');
    expect(output).toContain('Superseded');
    expect(output).not.toContain('\u001b');
    expect(output).not.toContain('[{"id":');

    const narrowDetail = renderAppDetailHuman(
      {
        slug: 'web',
        name: 'Storefront',
        status: 'running',
        domain: 'web.example.com',
        port: 3000,
        tlsEnabled: true,
        sourceType: 'git',
        lastDeployedAt: '2026-12-08T10:16:00.000Z',
        currentReleaseId: '20261208-101500-ccc111',
        releases: [
          {
            id: '20261208-101500-ccc111',
            status: 'active',
            createdAt: '2026-12-08T10:15:00.000Z',
            activatedAt: '2026-12-08T10:16:00.000Z',
          },
        ],
      },
      60
    );
    expect(narrowDetail).toContain('FIELD');
    expect(narrowDetail).toContain('2026-12-08 10:15:00Z');
    expect(narrowDetail).toContain('Active');

    const empty = renderAppDetailHuman(
      {
        slug: 'draft-app',
        name: 'Draft',
        status: 'draft',
        domain: 'draft.example.com',
        port: 3001,
        tlsEnabled: false,
        sourceType: 'local',
        lastDeployedAt: null,
        currentReleaseId: null,
        releases: [],
      },
      80
    );
    expect(empty).toContain('Disabled');
    expect(empty).toContain('Local');
    expect(empty).toContain('Releases:\n(no releases)\n');

    const fallback = renderAppDetailHuman({ unexpected: true }, 80);
    expect(fallback).toContain('unexpected');
  });

  it('formats app operations cleanly for both queued responses and direct status lookups', () => {
    const queued = renderAppOperationHuman(
      {
        operation: {
          id: 'op_c16587f2-d387-4a94-a773-2d44ebe53827',
          trigger: 'manual',
          appId: 'app-1',
          type: 'rollback',
          status: 'queued',
          phase: 'queued',
          createdAt: '2026-12-14T17:00:00.000Z',
        },
      },
      100
    );
    expect(queued).toContain('op_c16587f2-d387-4a94-a773-2d44ebe53827');
    expect(queued).toContain('Rollback');
    expect(queued).toContain('Queued');
    expect(queued).toContain('Manual');
    expect(queued).toContain('2026-12-14 17:00:00Z');
    expect(queued).not.toContain('{"id":');

    const failedWide = renderAppOperationHuman(
      {
        id: 'op_c16587f2-d387-4a94-a773-2d44ebe53828',
        trigger: 'auto',
        appId: 'app-1',
        type: 'deploy',
        status: 'failed',
        phase: 'health',
        createdAt: '2026-12-14T17:00:00.000Z',
        scheduledFor: '2026-12-14T16:59:00.000Z',
        startedAt: '2026-12-14T17:00:05.000Z',
        deadlineAt: '2026-12-14T17:15:00.000Z',
        completedAt: '2026-12-14T17:01:00.000Z',
        workerId: 'worker-1',
        errorCode: 'HEALTH_TIMEOUT',
        error: 'Timed out\u001b[31m',
      },
      100
    );
    expect(failedWide).toContain('scheduledFor');
    expect(failedWide).toContain('deadlineAt');
    expect(failedWide).toContain('2026-12-14 16:59:00Z');
    expect(failedWide).toContain('2026-12-14 17:00:05Z');
    expect(failedWide).toContain('2026-12-14 17:15:00Z');
    expect(failedWide).toContain('2026-12-14 17:01:00Z');
    expect(failedWide).not.toContain('\u001b');

    const failedNarrow = renderAppOperationHuman(
      {
        id: 'op_c16587f2-d387-4a94-a773-2d44ebe53828',
        trigger: 'auto',
        appId: 'app-1',
        type: 'deploy',
        status: 'failed',
        phase: 'health',
        createdAt: '2026-12-14T17:00:00.000Z',
        scheduledFor: '2026-12-14T16:59:00.000Z',
        startedAt: '2026-12-14T17:00:05.000Z',
        deadlineAt: '2026-12-14T17:15:00.000Z',
        completedAt: '2026-12-14T17:01:00.000Z',
        workerId: 'worker-1',
        errorCode: 'HEALTH_TIMEOUT',
        error: 'Timed out\u001b[31m',
      },
      36
    );
    expect(failedNarrow).toContain('FIELD');
    expect(failedNarrow).toContain('Deploy');
    expect(failedNarrow).toContain('Failed');
    expect(failedNarrow).toContain('Health check');
    expect(failedNarrow).toContain('Automatic');
    expect(failedNarrow).toContain('HEALTH_TIMEOUT');
    expect(failedNarrow).not.toContain('\u001b');
    expect(failedNarrow.split('\n').every((line) => line.length <= 36)).toBe(true);

    const fallback = renderAppOperationHuman({ unexpected: true }, 80);
    expect(fallback).toContain('unexpected');
  });

  it('formats system reboot responses cleanly with status and detail', () => {
    const requested = renderSystemRebootHuman({ status: 'requested' }, 100);
    expect(requested).toContain('Reboot requested');
    expect(requested).toContain('Host reboot command issued');

    const simulated = renderSystemRebootHuman({ status: 'simulated' }, 100);
    expect(simulated).toContain('Simulated (development/test mode)');
    expect(simulated).toContain('not in production mode');

    const simulatedNarrow = renderSystemRebootHuman({ status: 'simulated' }, 36);
    expect(simulatedNarrow).toContain('FIELD');
    expect(simulatedNarrow).toContain('Simulated');
    expect(simulatedNarrow.split('\n').every((line) => line.length <= 36)).toBe(true);

    const fallback = renderSystemRebootHuman({ unexpected: true }, 80);
    expect(fallback).toContain('unexpected');
  });

  it('formats cron snapshots, jobs, runs, and mutations cleanly without raw JSON blobs', () => {
    const job = {
      id: 'abc123def456',
      minute: '0',
      hour: '3',
      dayOfMonth: '*',
      month: '*',
      dayOfWeek: '*',
      command: '/usr/local/bin/backup.sh\u001b[31m',
      expression: '0 3 * * *',
      user: 'root',
      source: 'user',
      enabled: true,
      nextRuns: ['2026-12-21T03:00:00.000Z', '2026-12-22T03:00:00.000Z'],
    };

    const snapshot = renderCronsSnapshotHuman(
      {
        source: 'crontab',
        crontabAvailable: true,
        summary: {
          total: 2,
          active: 1,
          disabled: 1,
          userCrons: 1,
          systemCrons: 1,
          nextRunJob: 'abc123def456',
          nextRunTime: '2026-12-21T03:00:00.000Z',
        },
        jobs: [
          job,
          {
            ...job,
            id: 'sys001',
            source: 'etc-cron.d',
            enabled: false,
            nextRuns: [],
          },
        ],
        systemDirs: [{ name: 'etc-cron.d', path: '/etc/cron.d', count: 1, scripts: ['sys'] }],
        recentLogs: [{ timestamp: '2026-12-20T03:00:00.000Z' }],
        timestamp: '2026-12-20T07:00:00.000Z',
      },
      120
    );
    expect(snapshot).toContain('Crontab');
    expect(snapshot).toContain('Available');
    expect(snapshot).toContain('Jobs (2):');
    expect(snapshot).toContain('abc123def456');
    expect(snapshot).toContain('0 3 * * *');
    expect(snapshot).toContain('Enabled');
    expect(snapshot).toContain('Disabled');
    expect(snapshot).toContain('cron.d');
    expect(snapshot).toContain('2026-12-21 03:00:00Z');
    expect(snapshot).toContain('System directories: etc-cron.d (1)');
    expect(snapshot).not.toContain('\u001b');
    expect(snapshot).not.toContain('[{"id":');

    const emptySnapshot = renderCronsSnapshotHuman(
      {
        source: 'mock',
        crontabAvailable: false,
        crontabError: 'crontab missing',
        summary: { total: 0, active: 0, disabled: 0, userCrons: 0, systemCrons: 0 },
        jobs: [],
        systemDirs: [],
        recentLogs: [],
      },
      80
    );
    expect(emptySnapshot).toContain('Mock (demo)');
    expect(emptySnapshot).toContain('Unavailable');
    expect(emptySnapshot).toContain('crontab missing');
    expect(emptySnapshot).toContain('Jobs:\n(no jobs)\n');

    const jobView = renderCronJobHuman(job, 100);
    expect(jobView).toContain('abc123def456');
    expect(jobView).toContain('2026-12-21 03:00:00Z, 2026-12-22 03:00:00Z');
    expect(jobView).not.toContain('["2026-');
    expect(jobView).not.toContain('\u001b');

    const runsView = renderCronRunsHuman(
      [
        {
          runId: 'run-1',
          jobId: 'abc123def456',
          command: '/bin/true',
          pid: 42,
          status: 'completed',
          exitCode: 0,
          stdout: '',
          stderr: '',
          startedAt: '2026-12-20T03:00:00.000Z',
          finishedAt: '2026-12-20T03:00:02.000Z',
        },
      ],
      'abc123def456',
      110
    );
    expect(runsView).toContain('Job: abc123def456 (1 run)');
    expect(runsView).toContain('Completed');
    expect(runsView).toContain('2026-12-20 03:00:00Z');
    expect(runsView).toContain('2026-12-20 03:00:02Z');
    expect(runsView).not.toContain('FIELD');
    expect(runsView).not.toContain('output:');
    expect(runsView).not.toContain('errors:');

    const runsWithOutput = renderCronRunsHuman(
      [
        {
          runId: 'run-out\u001b[31m',
          jobId: 'abc123def456',
          command: '/bin/echo hi',
          pid: 43,
          status: 'failed',
          exitCode: 1,
          stdout: 'ok\n\u001b[32mline2',
          stderr: 'warn\tmsg',
          startedAt: '2026-12-20T03:00:00.000Z',
          finishedAt: '2026-12-20T03:00:01.000Z',
        },
      ],
      'abc123def456',
      110
    );
    expect(runsWithOutput).toContain('Run run-out [31m output:\nok\n [32mline2\n');
    expect(runsWithOutput).toContain('Run run-out [31m errors:\nwarn\tmsg\n');
    expect(runsWithOutput).not.toContain('\u001b');

    const emptyRuns = renderCronRunsHuman([], 'abc123def456', 80);
    expect(emptyRuns).toBe('Job: abc123def456 (0 runs)\n(no manual runs)\n');

    const runStatus = renderCronRunStatusHuman(
      {
        runId: 'run-2',
        jobId: 'abc123def456',
        command: '/bin/echo hi',
        pid: 99,
        status: 'failed',
        exitCode: 1,
        stdout: 'line1\n\u001b[31mline2',
        stderr: 'boom',
        startedAt: '2026-12-20T03:00:00.000Z',
        finishedAt: '2026-12-20T03:00:01.000Z',
      },
      80
    );
    expect(runStatus).toContain('Failed');
    expect(runStatus).toContain('2026-12-20 03:00:00Z');
    expect(runStatus).toContain('2026-12-20 03:00:01Z');
    expect(runStatus).toContain('Output:\nline1\n [31mline2\n');
    expect(runStatus).toContain('Errors:\nboom\n');
    expect(runStatus).not.toContain('\u001b');

    const mutation = renderCronMutationHuman(
      { success: true, message: 'Cron job created successfully', job },
      80
    );
    expect(mutation).toContain('Succeeded');
    expect(mutation).toContain('Cron job created successfully');
    expect(mutation).toContain('Job:\n');
    expect(mutation).not.toContain('{"id":');

    const narrowJob = renderCronJobHuman(job, 36);
    expect(narrowJob).toContain('FIELD');
    expect(narrowJob.split('\n').every((line) => line.length <= 36)).toBe(true);

    expect(renderCronsSnapshotHuman({ unexpected: true }, 80)).toContain('unexpected');
    expect(renderCronJobHuman({ unexpected: true }, 80)).toContain('unexpected');
    expect(renderCronRunsHuman({ unexpected: true }, 'abc', 80)).toContain('unexpected');
    expect(renderCronRunStatusHuman({ unexpected: true }, 80)).toContain('unexpected');
    expect(renderCronMutationHuman({ unexpected: true }, 80)).toContain('unexpected');
  });

  it('formats script-runner schedules cleanly for read, update, null, narrow, and delete responses', () => {
    const scriptId = 'c16587f2-d387-4a94-a773-2d44ebe53827';
    const intervalRead = renderScriptScheduleHuman(
      {
        id: scriptId,
        schedule: {
          enabled: true,
          nextRunAt: '2026-12-21T05:30:00.000Z',
          intervalMinutes: 30,
          calendar: null,
        },
      },
      90
    );
    expect(intervalRead).toContain('Enabled');
    expect(intervalRead).toContain('Every 30 minutes');
    expect(intervalRead).toContain('2026-12-21T05:30:00.000Z');
    expect(intervalRead).not.toContain('{"enabled":');

    const calendarUpdate = renderScriptScheduleHuman(
      {
        scriptId,
        enabled: false,
        calendar: { frequency: 'weekdays', time: '04:30', timeZone: 'UTC' },
        lastAttemptAt: '2026-12-20T04:30:00.000Z',
        lastOutcome: 'failed',
        lastError: 'Worker offline\u001b[31m',
      },
      90
    );
    expect(calendarUpdate).toContain('Disabled');
    expect(calendarUpdate).toContain('Weekdays at 04:30 (UTC)');
    expect(calendarUpdate).toContain('Failed');
    expect(calendarUpdate).toContain('Worker offline');
    expect(calendarUpdate).not.toContain('\u001b');
    expect(calendarUpdate).not.toContain('{"frequency":');

    expect(
      renderScriptScheduleHuman(
        {
          id: scriptId,
          schedule: { enabled: true, intervalMinutes: 60 },
        },
        80
      )
    ).toContain('Every 1 hour');
    expect(
      renderScriptScheduleHuman(
        {
          id: scriptId,
          schedule: { enabled: true, intervalMinutes: 120 },
        },
        80
      )
    ).toContain('Every 2 hours');

    const empty = renderScriptScheduleHuman({ id: scriptId, schedule: null }, 80);
    expect(empty).toContain('Not scheduled');
    expect(empty).toContain('—');

    const narrow = renderScriptScheduleHuman(
      {
        id: scriptId,
        schedule: {
          enabled: true,
          nextRunAt: '2026-12-21T05:30:00.000Z',
          calendar: { frequency: 'daily', time: '04:30', timeZone: 'America/New_York' },
        },
      },
      36
    );
    expect(narrow).toContain('FIELD');
    expect(narrow.split('\n').every((line) => line.length <= 36)).toBe(true);

    const removed = renderScriptScheduleDeleteHuman({ id: scriptId, deleted: true }, 80);
    expect(removed).toContain(scriptId);
    expect(removed).toContain('Schedule removed');
    expect(renderScriptScheduleDeleteHuman({ id: scriptId, deleted: false }, 80)).toContain(
      'Unchanged'
    );

    expect(renderScriptScheduleHuman({ unexpected: true }, 80)).toContain('unexpected');
    expect(renderScriptScheduleDeleteHuman({ unexpected: true }, 80)).toContain('unexpected');
  });

  it('formats script-runner runs for list, detail, stop, and output without raw JSON blobs', () => {
    const runId = 'c16587f2-d387-4a94-a773-2d44ebe53828';
    const scriptId = 'c16587f2-d387-4a94-a773-2d44ebe53827';

    expect(renderScriptRunListHuman([], 80)).toBe('(no runs)\n');
    const list = renderScriptRunListHuman(
      [
        {
          id: runId,
          scriptId,
          title: 'Nightly backup',
          language: 'python',
          status: 'timed_out',
          exitCode: 124,
          createdAt: '2026-12-21T12:00:00.000Z',
          startedAt: '2026-12-21T12:00:01.000Z',
          finishedAt: '2026-12-21T12:05:00.000Z',
          stopRequestedAt: null,
        },
      ],
      100
    );
    expect(list).toContain('Nightly backup');
    expect(list).toContain('Python');
    expect(list).toContain('Timed out');
    expect(list).toContain('124');
    expect(list).not.toContain('timed_out');
    expect(list).toContain('2026-12-21 12:00:00Z');

    const narrowList = renderScriptRunListHuman(
      [
        {
          id: runId,
          scriptId,
          title: 'Nightly backup',
          language: 'python',
          status: 'timed_out',
          exitCode: 124,
          createdAt: '2026-12-21T12:00:00.000Z',
        },
      ],
      60
    );
    expect(narrowList).toContain('FIELD');
    expect(narrowList).toContain('Nightly backup');

    const detail = renderScriptRunDetailHuman(
      {
        id: runId,
        scriptId: null,
        title: 'Ad-hoc check',
        language: 'node',
        status: 'running',
        exitCode: null,
        createdAt: '2026-12-21T12:00:00.000Z',
        startedAt: '2026-12-21T12:00:02.000Z',
        finishedAt: null,
        stopRequestedAt: '2026-12-21T12:00:10.000Z',
      },
      80
    );
    expect(detail).toContain('Node.js');
    expect(detail).toContain('Running');
    expect(detail).toContain('stopRequestedAt');
    expect(detail).toContain('2026-12-21 12:00:00Z');
    expect(detail).toContain('2026-12-21 12:00:02Z');
    expect(detail).toContain('2026-12-21 12:00:10Z');
    expect(detail).toContain('—');

    const stopping = renderScriptRunStopHuman(
      {
        id: runId,
        status: 'running',
        stopRequestedAt: '2026-12-21T12:00:10.000Z',
      },
      80
    );
    expect(stopping).toContain('Running');
    expect(stopping).toContain('2026-12-21 12:00:10Z');
    expect(stopping).toContain(`servermon get script-runner.runs ${runId}`);
    const unsafe = renderScriptRunStopHuman({
      id: 'bad; echo unsafe\u001b[31m',
      status: 'running',
      stopRequestedAt: '2026-12-21T12:00:10.000Z',
    });
    expect(unsafe).not.toContain('servermon get script-runner.runs');
    expect(unsafe).not.toContain('\u001b');

    const stopped = renderScriptRunStopHuman(
      {
        id: runId,
        status: 'stopped',
        stopRequestedAt: '2026-12-21T12:00:10.000Z',
      },
      80
    );
    expect(stopped).toContain('Stopped');
    expect(stopped).not.toContain('servermon get script-runner.runs');

    const emptyOutput = renderScriptRunOutputHuman(
      { id: runId, status: 'queued', truncated: false, entries: [] },
      80
    );
    expect(emptyOutput).toBe(`Run: ${runId} (Queued)\n(no output)\n`);

    const output = renderScriptRunOutputHuman(
      {
        id: runId,
        status: 'failed',
        truncated: true,
        entries: [
          {
            time: '2026-12-21T12:00:02.000Z',
            stream: 'stdout',
            text: 'line 1\u001b[31m\tok\n',
          },
          {
            time: '2026-12-21T12:00:03.000Z',
            stream: 'stderr',
            text: 'boom\r\n',
          },
        ],
      },
      80
    );
    expect(output).toContain(`Run: ${runId} (Failed) — output truncated`);
    expect(output).toContain('2026-12-21T12:00:02.000Z [stdout] line 1 [31m\tok\n');
    expect(output).toContain('2026-12-21T12:00:03.000Z [stderr] boom\n');
    expect(output).not.toContain('\u001b');
    expect(output).not.toContain('[{"time"');

    expect(renderScriptRunListHuman({ unexpected: true }, 80)).toContain('unexpected');
    expect(renderScriptRunDetailHuman({ unexpected: true }, 80)).toContain('unexpected');
    expect(renderScriptRunStopHuman({ unexpected: true }, 80)).toContain('unexpected');
    expect(renderScriptRunOutputHuman({ unexpected: true }, 80)).toContain('unexpected');
  });

  it('formats database list output with readable engines, statuses, and endpoints', () => {
    expect(renderDatabaseListHuman([], 80)).toBe('(no databases)\n');
    const output = renderDatabaseListHuman(
      [
        {
          name: 'orders\u001b[31m',
          templateId: 'postgres',
          version: '17',
          status: 'running',
          port: 5432,
          endpoint: {
            host: 'orders.db.example.com',
            port: 15432,
            status: 'listening',
            cidrs: ['203.0.113.10/32'],
          },
        },
        {
          name: 'analytics',
          templateId: 'mongo',
          version: '8.0',
          status: 'stopped',
          port: 27017,
          endpoint: null,
        },
      ],
      100
    );
    expect(output).toContain('PostgreSQL 17');
    expect(output).toContain('Running');
    expect(output).toContain('orders.db.example.com:15432 (Listening)');
    expect(output).toContain('MongoDB 8.0');
    expect(output).toContain('Stopped');
    expect(output).toContain('Private');
    expect(output).not.toContain('{"host"');
    expect(output).not.toContain('\u001b');
    expect(renderDatabaseListHuman({ unexpected: true }, 80)).toContain('unexpected');
  });

  it('formats database detail output without raw JSON blobs and preserves CA guidance', () => {
    const detail = {
      id: '660000000000000000000001',
      name: 'orders',
      slug: 'orders',
      nodeId: 'fleet-01',
      templateId: 'postgres',
      version: '17',
      status: 'running',
      port: 5432,
      sslMode: 'require',
      dataPath: '/data/orders',
      username: 'orders_app',
      databaseName: 'orders',
      backupHours: 24,
      lastBackupAt: '2026-12-25T10:00:00.000Z',
      reader: true,
      ca: '-----BEGIN CERTIFICATE-----\nsecret-pem\n-----END CERTIFICATE-----',
      operation: { action: 'deploy', state: 'succeeded', stage: 'done' },
      observed: { healthy: true, latencyMs: 4, connections: 3 },
      endpoint: {
        host: 'orders.db.example.com',
        port: 15432,
        status: 'listening',
        tlsMode: 'letsencrypt',
        allowAll: false,
        cidrs: ['203.0.113.10/32'],
        firewall: 'managed',
        srv: { mode: 'manual', state: 'verified' },
      },
      publicConnection: {
        maskedUri: 'postgresql://orders_app@orders.db.example.com:15432/orders?sslmode=verify-full',
      },
      connections: {
        record: {
          text: '_postgresql._tcp.srv-orders.db.example.com. 60 IN SRV 0 0 15432 orders.db.example.com.',
        },
      },
      backups: [
        {
          id: 'backup-1',
          bytes: 2 * 1024 * 1024,
          createdAt: '2026-12-25T10:00:00.000Z',
          restoredAt: '2026-12-25T11:00:00.000Z',
        },
      ],
      logs: ['internal log'],
      explorer: { status: 'stopped', logs: [] },
    };
    const output = renderDatabaseDetailHuman(detail, undefined, 100);
    expect(output).toContain('PostgreSQL 17');
    expect(output).toContain('Running');
    expect(output).toContain('Every 24h');
    expect(output).toContain('Enabled');
    expect(output).toContain('Use --ca-file PATH to save the certificate.');
    expect(output).toContain('deploy — Succeeded (done)');
    expect(output).toContain('Healthy · 4ms · 3 conns');
    expect(output).toContain('orders.db.example.com:15432 (Listening)');
    expect(output).toContain("Let's Encrypt");
    expect(output).toContain('203.0.113.10/32');
    expect(output).toContain('Managed');
    expect(output).toContain('Manual (Verified)');
    expect(output).toContain('Recovery points (1):');
    expect(output).toContain('2.0 MiB');
    expect(output).toContain('2026-12-25 10:00:00Z');
    expect(output).not.toContain('BEGIN CERTIFICATE');
    expect(output).not.toContain('{"action"');
    expect(output).not.toContain('{"healthy"');
    expect(output).not.toContain('{"host"');
    expect(output).not.toContain('internal log');

    const fullUuid = '11111111-1111-1111-1111-111111111111';
    const withRenewalWarning = renderDatabaseDetailHuman(
      {
        ...detail,
        endpoint: { ...detail.endpoint, renewalFailed: true },
        backups: [{ id: fullUuid, bytes: 1024, createdAt: '2026-12-25T10:00:00.000Z' }],
      },
      undefined,
      100
    );
    expect(withRenewalWarning).toContain('tlsRenewal');
    expect(withRenewalWarning).toContain('Failed');
    expect(withRenewalWarning).toContain(fullUuid);

    const withCaPath = renderDatabaseDetailHuman(detail, '/tmp/orders-ca.pem', 100);
    expect(withCaPath).toContain('/tmp/orders-ca.pem');

    const noCa = renderDatabaseDetailHuman({ ...detail, ca: undefined, endpoint: null }, undefined);
    expect(noCa).toContain('Unavailable');
    expect(noCa).toContain('Private');
    expect(renderDatabaseDetailHuman({ ca: 'pem', custom: 'x' }, 'ca.pem', 80)).toContain('ca.pem');
  });

  it('formats database backups and endpoints lists cleanly', () => {
    expect(renderDatabaseBackupsListHuman([], 80)).toBe('(no recovery points)\n');
    const backups = renderDatabaseBackupsListHuman(
      [
        {
          id: '11111111-1111-1111-1111-111111111111',
          templateId: 'mysql',
          version: '8.4',
          bytes: 1536,
          createdAt: '2026-12-25T08:00:00.000Z',
        },
        {
          id: '22222222-2222-2222-2222-222222222222',
          templateId: 'postgres',
          version: '17',
          bytes: 3 * 1024 ** 3,
          createdAt: '2026-12-25T09:00:00.000Z',
          restoredAt: '2026-12-25T09:30:00.000Z',
        },
      ],
      120
    );
    const narrowBackups = renderDatabaseBackupsListHuman(
      [{ id: '11111111-1111-1111-1111-111111111111', templateId: 'mysql' }],
      80
    );
    expect(narrowBackups).toContain('11111111-1111-1111-1111-111111111111');
    expect(backups).toContain('MySQL 8.4');
    expect(backups).toContain('1.5 KiB');
    expect(backups).toContain('PostgreSQL 17');
    expect(backups).toContain('3.00 GiB');
    expect(backups).toContain('2026-12-25 09:30:00Z');
    expect(renderDatabaseBackupsListHuman({ unexpected: true }, 80)).toContain('unexpected');

    expect(renderDatabaseEndpointsListHuman([], 80)).toBe('(no published endpoints)\n');
    const endpoints = renderDatabaseEndpointsListHuman(
      [
        {
          id: '660000000000000000000001',
          nodeId: 'hub',
          host: 'orders.db.example.com',
          port: 15432,
          status: 'listening',
          tlsMode: 'private',
          allowAll: true,
          cidrs: [],
          firewall: 'managed',
          srv: { mode: 'cloudflare', state: 'pending' },
        },
      ],
      120
    );
    expect(endpoints).toContain('orders.db.example.com:15432');
    expect(endpoints).toContain('Listening');
    expect(endpoints).toContain('Private CA');
    expect(endpoints).toContain('All clients');
    expect(endpoints).toContain('Managed');
    expect(endpoints).toContain('Cloudflare (Pending)');
    expect(endpoints).not.toContain('{"mode"');
    const wideEndpoints = renderDatabaseEndpointsListHuman(
      [
        {
          id: '660000000000000000000001',
          nodeId: 'hub',
          host: 'orders.db.example.com',
          port: 15432,
          status: 'listening',
          tlsMode: 'private',
          allowAll: true,
          cidrs: [],
          firewall: 'managed',
          srv: { mode: 'cloudflare', state: 'pending' },
        },
      ],
      160
    );
    expect(wideEndpoints).toContain('ENDPOINT');
    expect(wideEndpoints).toContain('orders.db.example.com:15432');
    expect(renderDatabaseEndpointsListHuman({ unexpected: true }, 80)).toContain('unexpected');
  });

  it('formats database job submissions and waited health results without raw JSON blobs', () => {
    const queued = renderDatabaseJobHuman(
      {
        id: '660000000000000000000001',
        nodeId: 'fleet-01',
        operationId: '26c07a77-108f-48e2-8f6f-0335db88a6e0',
      },
      100
    );
    expect(queued).toContain('660000000000000000000001');
    expect(queued).toContain('fleet-01');
    expect(queued).toContain('26c07a77-108f-48e2-8f6f-0335db88a6e0');
    expect(queued).toContain('Queued');

    const completed = renderDatabaseJobHuman(
      {
        id: '660000000000000000000001',
        nodeId: 'hub',
        operationId: '26c07a77-108f-48e2-8f6f-0335db88a6e0',
        operation: {
          id: '26c07a77-108f-48e2-8f6f-0335db88a6e0',
          state: 'succeeded',
          stage: 'done',
        },
        observed: { healthy: true, latencyMs: 5, connections: 1 },
      },
      100
    );
    expect(completed).toContain('Succeeded');
    expect(completed).toContain('done');
    expect(completed).toContain('Healthy · 5ms · 1 conn');
    expect(completed).not.toContain('{"id"');
    expect(completed).not.toContain('{"healthy"');

    const unhealthy = renderDatabaseJobHuman(
      {
        id: '660000000000000000000001',
        nodeId: 'hub',
        operationId: '26c07a77-108f-48e2-8f6f-0335db88a6e0',
        operation: {
          id: '26c07a77-108f-48e2-8f6f-0335db88a6e0',
          state: 'succeeded',
          stage: 'done',
        },
        observed: { healthy: false, error: 'TLS handshake failed\u001b[31m' },
      },
      36
    );
    expect(unhealthy).toContain('Unhealthy: TLS hand');
    expect(unhealthy).toContain('shake failed');
    expect(unhealthy).not.toContain('\u001b');
    expect(unhealthy.split('\n').every((line) => line.length <= 36)).toBe(true);

    expect(renderDatabaseJobHuman({ unexpected: true }, 80)).toContain('unexpected');
  });

  it('formats python environments list and detail views cleanly without raw JSON blobs', () => {
    const empty = renderPythonEnvironmentsListHuman([], 120);
    expect(empty).toBe('(no python environments)\n');

    const envs = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'data-pipeline\u001b[31m',
        activeRevisionId: 'rev-2',
        pythonVersion: '3.12.7',
        latestStage: 'ready',
        revisionCount: 2,
        diskBytes: 104857600,
        deleting: false,
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'old-env',
        activeRevisionId: null,
        pythonVersion: null,
        latestStage: 'removing',
        revisionCount: 1,
        diskBytes: 512,
        deleting: true,
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'draft-env',
        activeRevisionId: null,
        pythonVersion: null,
        latestStage: null,
        revisionCount: 0,
        diskBytes: 0,
        deleting: false,
      },
    ];

    const wide = renderPythonEnvironmentsListHuman(envs, 140);
    expect(wide).toContain('ID');
    expect(wide).toContain('data-pipeline');
    expect(wide).toContain('3.12.7');
    expect(wide).toContain('Ready');
    expect(wide).toContain('Active');
    expect(wide).toContain('100.0 MiB');
    expect(wide).toContain('Removing');
    expect(wide).toContain('Deleting');
    expect(wide).toContain('512 B');
    expect(wide).toContain('Inactive');
    expect(wide).not.toContain('\u001b');
    expect(wide).not.toContain('[{"id"');

    const narrow = renderPythonEnvironmentsListHuman([envs[0]], 50);
    expect(narrow).toContain('FIELD');
    expect(narrow).toContain('100.0 MiB');
    expect(narrow.split('\n').every((line) => line.length <= 50)).toBe(true);

    expect(renderPythonEnvironmentsListHuman({ unexpected: true }, 80)).toContain('unexpected');

    const detail = renderPythonEnvironmentDetailHuman(
      {
        ...envs[0],
        revisions: [
          {
            id: 'rev-2',
            stage: 'ready',
            pythonVersion: '3.12.7',
            packageCount: 14,
            diskBytes: 62914560,
            createdAt: '2026-12-20T10:00:00.000Z',
            finishedAt: '2026-12-20T10:02:00.000Z',
          },
          {
            id: 'rev-1',
            stage: 'failed',
            pythonVersion: '3.12.6',
            packageCount: null,
            diskBytes: null,
            createdAt: '2026-12-19T08:30:00.000Z',
            finishedAt: null,
          },
        ],
      },
      140
    );
    expect(detail).toContain('Revisions (2):');
    expect(detail).toContain('rev-2');
    expect(detail).toContain('Yes');
    expect(detail).toContain('60.0 MiB');
    expect(detail).toContain('Failed');
    expect(detail).toContain('2026-12-20 10:00:00Z');
    expect(detail).toContain('2026-12-20 10:02:00Z');
    expect(detail).toContain('2026-12-19 08:30:00Z');
    expect(detail).not.toContain('[{"id"');

    const narrowDetail = renderPythonEnvironmentDetailHuman(
      {
        ...envs[0],
        revisions: [
          {
            id: 'rev-2',
            stage: 'ready',
            pythonVersion: '3.12.7',
            packageCount: 14,
            diskBytes: 1024,
            createdAt: '2026-12-20T10:00:00.000Z',
            finishedAt: null,
          },
        ],
      },
      60
    );
    expect(narrowDetail).toContain('Revisions (1):');
    expect(narrowDetail).toContain('1.0 KiB');
    expect(narrowDetail.split('\n').every((line) => line.length <= 60)).toBe(true);

    const noRevisions = renderPythonEnvironmentDetailHuman({ ...envs[2], revisions: [] }, 100);
    expect(noRevisions).toContain('Revisions:\n(no revisions)\n');
    expect(renderPythonEnvironmentDetailHuman({ unexpected: true }, 80)).toContain('unexpected');
  });
});
