/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { CliError } from '../lib/cli/contract';
import { describeRunnerResources, invokeAiRunner, renderAiRunnerHuman } from './ai-runner';

describe('AI Runner CLI helpers', () => {
  it('adds preview usage and exampleInput when describing ai-runner.bundle', () => {
    const described = describeRunnerResources([
      {
        name: 'ai-runner.bundle',
        description: 'Portable AI Runner configuration bundles',
        actions: [
          {
            name: 'preview',
            scope: 'read',
            description: 'Preview import conflicts and missing references',
          },
        ],
      },
    ]);

    expect(described[0].actions[0]).toMatchObject({
      name: 'preview',
      usage: 'servermon run ai-runner.bundle preview --input FILE',
      exampleInput: {
        bundle: {
          kind: 'servermon.ai-runner.bundle',
          version: 1,
          resources: { profiles: [] },
        },
        selectedResources: ['profiles'],
      },
    });
  });

  it('requires --input with an actionable command suggestion for preview', async () => {
    await expect(
      invokeAiRunner(
        { positionals: ['run', 'ai-runner.bundle', 'preview'], values: {} },
        'ai-runner.bundle',
        'preview'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('--input FILE'),
      fields: ['servermon run ai-runner.bundle preview --input FILE'],
    } satisfies Partial<CliError>);
  });

  it('renders bundle preview summary, resources, conflicts, and missing references cleanly', () => {
    const output = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.bundle', 'preview'], values: {} },
      {
        valid: false,
        resources: {
          settings: { incoming: 1, conflicts: 1 },
          profiles: { incoming: 2, conflicts: 0 },
          workspaces: { incoming: 0, conflicts: 0 },
          prompts: { incoming: 0, conflicts: 0 },
          promptTemplates: { incoming: 0, conflicts: 0 },
          schedules: { incoming: 1, conflicts: 1 },
        },
        conflicts: [
          {
            resource: 'settings',
            key: 'settings',
            label: 'AI Runner settings',
            incomingSummary: 'Schedules enabled, 3 concurrent runs',
          },
          {
            resource: 'schedules',
            key: 'nightly\u001b[31m',
            label: 'Nightly',
            existingId: '507f1f77bcf86cd799439011',
            incomingSummary: '0 2 * * *',
          },
        ],
        missingReferences: ['Schedule "Nightly" references missing prompt "Lint"'],
      },
      130
    );

    expect(output).toContain('Missing references');
    expect(output).toContain('Settings');
    expect(output).toContain('Profiles');
    expect(output).toContain('Schedules');
    expect(output).not.toContain('Workspaces');
    expect(output).toContain('Conflicts:');
    expect(output).toContain('AI Runner settings (settings)');
    expect(output).toContain('—');
    expect(output).toContain('507f1f77bcf86cd799439011');
    expect(output).toContain('Missing references:');
    expect(output).toContain('Schedule "Nightly" references missing prompt "Lint"');
    expect(output).not.toContain('\u001b');
    expect(output).not.toContain('{"incoming"');
  });

  it('renders clean empty states and fits narrow terminals for bundle preview', () => {
    const output = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.bundle', 'preview'], values: {} },
      {
        valid: true,
        resources: {
          settings: { incoming: 0, conflicts: 0 },
          profiles: { incoming: 1, conflicts: 0 },
          workspaces: { incoming: 0, conflicts: 0 },
          prompts: { incoming: 0, conflicts: 0 },
          promptTemplates: { incoming: 0, conflicts: 0 },
          schedules: { incoming: 0, conflicts: 0 },
        },
        conflicts: [],
        missingReferences: [],
      },
      36
    );

    expect(output).toContain('Ready to import');
    expect(output).toContain('Conflicts: None');
    expect(output).not.toContain('Missing references:');
    expect(output.split('\n').every((line: string) => line.length <= 36)).toBe(true);
  });

  it('falls back to standard rendering for unexpected preview payloads', () => {
    const output = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.bundle', 'preview'], values: {} },
      { name: 'mock', input: { ok: true } },
      80
    );

    expect(output).toContain('mock');
  });

  it('renders known workspace directories as a scannable list', () => {
    const output = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.workspaces', 'directories'], values: {} },
      { directories: ['/srv/projects/demo app', '/opt/servermon/repo'] },
      80
    );

    expect(output).toContain('Known directories:');
    expect(output).toContain('  /srv/projects/demo app');
    expect(output).toContain('  /opt/servermon/repo');
    expect(output).not.toContain('[');
    expect(output).not.toContain('","');
  });

  it('renders a clean empty state and falls back for unexpected directories payloads', () => {
    const empty = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.workspaces', 'directories'], values: {} },
      { directories: [] },
      80
    );
    expect(empty).toBe('Known directories: None\n');

    const fallback = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.workspaces', 'directories'], values: {} },
      { name: 'mock' },
      80
    );
    expect(fallback).toContain('mock');
  });

  it('renders ai-runner status with readable schedule state and falls back cleanly', () => {
    const enabled = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner', 'status'], values: {} },
      {
        maxConcurrentRuns: 3,
        schedulesGloballyEnabled: true,
        queued: 1,
        running: 2,
        retrying: 0,
      },
      80
    );
    expect(enabled).toContain('Enabled');
    expect(enabled).toContain('maxConcurrentRuns');
    expect(enabled).not.toContain('schedulesGloballyEnabled');

    const disabled = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner', 'status'], values: {} },
      {
        maxConcurrentRuns: 1,
        schedulesGloballyEnabled: false,
        queued: 0,
        running: 0,
        retrying: 0,
      },
      40
    );
    expect(disabled).toContain('Disabled');
    expect(disabled.split('\n').every((line: string) => line.length <= 40)).toBe(true);

    const fallback = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner', 'status'], values: {} },
      { unexpected: true },
      80
    );
    expect(fallback).toContain('unexpected');
  });
});
