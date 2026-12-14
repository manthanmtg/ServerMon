import { describe, expect, it } from 'vitest';
import {
  renderAuthStatusHuman,
  renderEndpointLogsHuman,
  renderResult,
  renderScriptRunLaunchHuman,
  renderScriptRunnerStatusHuman,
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
});
