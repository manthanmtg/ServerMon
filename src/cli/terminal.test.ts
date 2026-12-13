import { describe, expect, it } from 'vitest';
import { renderAuthStatusHuman, renderResult, renderScriptRunnerStatusHuman } from './terminal';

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
});
