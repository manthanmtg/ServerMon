import { describe, expect, it } from 'vitest';
import {
  renderAppDetailHuman,
  renderAppOperationHuman,
  renderAuthStatusHuman,
  renderEndpointLogsHuman,
  renderResult,
  renderScriptRunLaunchHuman,
  renderScriptRunnerStatusHuman,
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
            triggeredBy: 'manual',
            createdAt: '2026-12-14T08:00:00.000Z',
          },
        ],
      },
      36
    );
    expect(narrow).toContain('FIELD');
    expect(narrow.split('\n').every((line) => line.length <= 36)).toBe(true);

    const empty = renderEndpointLogsHuman({ slug: 'billing-hook', total: 0, logs: [] }, 80);
    expect(empty).toBe('Endpoint: billing-hook (0 total)\n(no executions)\n');

    const fallback = renderEndpointLogsHuman({ unexpected: true }, 80);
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
    expect(output).toContain('Releases (2):');
    expect(output).toContain('20261208-101500-ccc111');
    expect(output).toContain('Superseded');
    expect(output).not.toContain('\u001b');
    expect(output).not.toContain('[{"id":');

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
    expect(queued).not.toContain('{"id":');

    const failedNarrow = renderAppOperationHuman(
      {
        id: 'op_c16587f2-d387-4a94-a773-2d44ebe53828',
        trigger: 'auto',
        appId: 'app-1',
        type: 'deploy',
        status: 'failed',
        phase: 'health',
        createdAt: '2026-12-14T17:00:00.000Z',
        startedAt: '2026-12-14T17:00:05.000Z',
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
});
