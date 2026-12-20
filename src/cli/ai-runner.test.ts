/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { CliError, getCliCommandSuggestions } from '../lib/cli/contract';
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

  it('rejects positional identifiers on ai-runner status with an actionable suggestion', async () => {
    await expect(
      invokeAiRunner(
        { positionals: ['run', 'ai-runner', 'status', 'extra'], values: {} },
        'ai-runner',
        'status',
        'extra'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('positional identifier'),
      fields: ['servermon run ai-runner status'],
    } satisfies Partial<CliError>);
  });

  it('adds exampleInput and usages when describing ai-runner.workspaces actions', () => {
    const described = describeRunnerResources([
      {
        name: 'ai-runner.workspaces',
        description: 'AI Runner workspaces and directory discovery',
        actions: [
          { name: 'create', scope: 'write', description: 'Create a workspace' },
          { name: 'update', scope: 'write', description: 'Update a workspace', idField: 'id' },
          { name: 'detect-git', scope: 'read', description: 'Check Git workspace' },
          {
            name: 'delete',
            scope: 'write',
            description: 'Delete a workspace',
            idField: 'id',
            confirmation: true,
          },
        ],
      },
    ]);

    expect(described[0].actions[0]).toMatchObject({
      name: 'create',
      usage: 'servermon create ai-runner.workspaces --input FILE',
      exampleInput: { name: 'App Repo', path: '/srv/projects/app' },
    });
    expect(described[0].actions[1]).toMatchObject({
      name: 'update',
      usage: 'servermon update ai-runner.workspaces ID --input FILE',
      exampleInput: { name: 'App Repo', enabled: true },
    });
    expect(described[0].actions[2]).toMatchObject({
      name: 'detect-git',
      usage: 'servermon run ai-runner.workspaces detect-git --input FILE',
      exampleInput: { path: '/srv/projects/app' },
    });
    expect(described[0].actions[3]).toMatchObject({
      name: 'delete',
      usage: 'servermon run ai-runner.workspaces delete ID -y',
    });
  });

  it('validates positional identifiers with actionable suggestions for ai-runner.workspaces', async () => {
    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.workspaces', 'directories', 'extra'],
          values: {},
        },
        'ai-runner.workspaces',
        'directories',
        'extra'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('positional identifier'),
      fields: ['servermon run ai-runner.workspaces directories'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.workspaces', 'detect-git', 'extra'],
          values: { input: '-' },
        },
        'ai-runner.workspaces',
        'detect-git',
        'extra'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('positional identifier'),
      fields: ['servermon run ai-runner.workspaces detect-git --input FILE'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        { positionals: ['get', 'ai-runner.workspaces'], values: {} },
        'ai-runner.workspaces',
        'get'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('target ID'),
      fields: ['servermon get ai-runner.workspaces ID'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        { positionals: ['update', 'ai-runner.workspaces'], values: {} },
        'ai-runner.workspaces',
        'update'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('target ID'),
      fields: ['servermon update ai-runner.workspaces ID --input FILE'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        { positionals: ['run', 'ai-runner.workspaces', 'delete'], values: { yes: true } },
        'ai-runner.workspaces',
        'delete'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('target ID'),
      fields: ['servermon run ai-runner.workspaces delete ID -y'],
    } satisfies Partial<CliError>);
  });

  it('validates disallowed options before confirmation and provides actionable -y hints', async () => {
    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.workspaces', 'delete', 'a'.repeat(24)],
          values: { limit: '5' },
        },
        'ai-runner.workspaces',
        'delete',
        'a'.repeat(24)
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('--limit'),
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.workspaces', 'delete', 'a'.repeat(24)],
          values: {},
        },
        'ai-runner.workspaces',
        'delete',
        'a'.repeat(24)
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('-y'),
      fields: ['servermon run ai-runner.workspaces delete ID -y'],
    } satisfies Partial<CliError>);
  });

  it('renders ai-runner.workspaces list, detail, detect-git, and delete cleanly', () => {
    const workspaces = [
      {
        _id: '507f1f77bcf86cd799439011',
        name: 'ServerMon\u001b[31m',
        path: '/opt/servermon/repo',
        blocking: false,
        isGitRepo: true,
        gitWorktreesEnabled: true,
        enabled: true,
        createdAt: '2026-12-13T10:00:00.000Z',
        updatedAt: '2026-12-13T12:00:00.000Z',
      },
      {
        _id: '507f1f77bcf86cd799439012',
        name: 'Scripts',
        path: '/srv/scripts',
        temporaryCopyEnabled: true,
        blocking: true,
        isGitRepo: false,
        gitWorktreesEnabled: false,
        enabled: false,
        notes: 'Manual folder',
        createdAt: '2026-12-13T10:00:00.000Z',
        updatedAt: '2026-12-13T12:00:00.000Z',
      },
    ];

    const listOutput = renderAiRunnerHuman(
      { positionals: ['list', 'ai-runner.workspaces'], values: {} },
      workspaces,
      120
    );
    expect(listOutput).toContain('Enabled');
    expect(listOutput).toContain('Disabled');
    expect(listOutput).toContain('Worktrees');
    expect(listOutput).toContain('Temporary Copy');
    expect(listOutput).not.toContain('\u001b');
    expect(listOutput).not.toContain('gitWorktreesEnabled');
    expect(listOutput.split('\n').every((line: string) => line.length <= 120)).toBe(true);

    const emptyList = renderAiRunnerHuman(
      { positionals: ['list', 'ai-runner.workspaces'], values: {} },
      [],
      100
    );
    expect(emptyList).toBe('(no results)\n');

    const detailOutput = renderAiRunnerHuman(
      { positionals: ['get', 'ai-runner.workspaces', workspaces[0]._id], values: {} },
      workspaces[0],
      80
    );
    expect(detailOutput).toContain('gitRepo');
    expect(detailOutput).toContain('gitWorktrees');
    expect(detailOutput).toContain('—');
    expect(detailOutput).not.toContain('\u001b');

    const detectGitOutput = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.workspaces', 'detect-git'], values: {} },
      { isGitRepo: true },
      80
    );
    expect(detectGitOutput).toContain('gitRepository');
    expect(detectGitOutput).toContain('Yes');

    const deleteOutput = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.workspaces', 'delete', workspaces[0]._id], values: {} },
      { id: workspaces[0]._id, deleted: true },
      80
    );
    expect(deleteOutput).toContain(workspaces[0]._id);
    expect(deleteOutput).toContain('Yes');

    const fallback = renderAiRunnerHuman(
      { positionals: ['get', 'ai-runner.workspaces', workspaces[0]._id], values: {} },
      { unexpected: true },
      80
    );
    expect(fallback).toContain('unexpected');
  });

  it('adds exampleInput and usages when describing ai-runner.prompt-templates actions', () => {
    const described = describeRunnerResources([
      {
        name: 'ai-runner.prompt-templates',
        description: 'Reusable AI Runner prompt templates',
        actions: [
          { name: 'list', scope: 'read', description: 'List prompt templates' },
          { name: 'get', scope: 'read', description: 'Read a prompt template', idField: 'id' },
          { name: 'create', scope: 'write', description: 'Create a prompt template' },
          {
            name: 'update',
            scope: 'write',
            description: 'Update a prompt template',
            idField: 'id',
          },
          {
            name: 'delete',
            scope: 'write',
            description: 'Delete a prompt template',
            idField: 'id',
            confirmation: true,
          },
        ],
      },
    ]);

    expect(described[0].actions[2]).toMatchObject({
      name: 'create',
      usage: 'servermon create ai-runner.prompt-templates --input FILE',
      exampleInput: {
        name: 'Code review',
        description: 'Review repository changes for safety and clarity.',
        content: 'Review changes in <AREA> focusing on <FOCUS>.',
        tags: ['review'],
      },
    });
    expect(described[0].actions[3]).toMatchObject({
      name: 'update',
      usage: 'servermon update ai-runner.prompt-templates ID --input FILE',
      exampleInput: {
        description: 'Updated review instructions.',
        tags: ['review', 'security'],
      },
    });
    expect(described[0].actions[4]).toMatchObject({
      name: 'delete',
      usage: 'servermon run ai-runner.prompt-templates delete ID -y',
    });
  });

  it('validates positional IDs, input, and confirmation for ai-runner.prompt-templates', async () => {
    await expect(
      invokeAiRunner(
        { positionals: ['get', 'ai-runner.prompt-templates'], values: {} },
        'ai-runner.prompt-templates',
        'get'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('target ID'),
      fields: ['servermon get ai-runner.prompt-templates ID'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        { positionals: ['create', 'ai-runner.prompt-templates'], values: {} },
        'ai-runner.prompt-templates',
        'create'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('--input FILE'),
      fields: ['servermon create ai-runner.prompt-templates --input FILE'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.prompt-templates', 'delete', 'a'.repeat(24)],
          values: {},
        },
        'ai-runner.prompt-templates',
        'delete',
        'a'.repeat(24)
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('-y'),
      fields: ['servermon run ai-runner.prompt-templates delete ID -y'],
    } satisfies Partial<CliError>);
  });

  it('renders ai-runner.prompt-templates list, detail, and delete cleanly', () => {
    const templates = [
      {
        _id: '507f1f77bcf86cd799439021',
        name: 'Review\u001b[31m',
        description: 'Inspect diff carefully',
        content: 'Review <AREA>\nFocus on\t<FOCUS>\u001b[32m',
        tags: ['review', 'security'],
        createdAt: '2026-12-13T10:00:00.000Z',
        updatedAt: '2026-12-13T12:00:00.000Z',
      },
      {
        _id: '507f1f77bcf86cd799439022',
        name: 'Simple',
        content: 'Run tests and summarize.',
        tags: [],
      },
    ];

    const listOutput = renderAiRunnerHuman(
      { positionals: ['list', 'ai-runner.prompt-templates'], values: {} },
      templates,
      120
    );
    expect(listOutput).toContain('AREA, FOCUS');
    expect(listOutput).toContain('review, security');
    expect(listOutput).toContain('Inspect diff carefully');
    expect(listOutput).toContain('—');
    expect(listOutput).not.toContain('Focus on');
    expect(listOutput).not.toContain('["review"');
    expect(listOutput).not.toContain('\u001b');
    expect(listOutput.split('\n').every((line: string) => line.length <= 120)).toBe(true);

    const emptyList = renderAiRunnerHuman(
      { positionals: ['list', 'ai-runner.prompt-templates'], values: {} },
      [],
      80
    );
    expect(emptyList).toBe('(no results)\n');

    const detailOutput = renderAiRunnerHuman(
      { positionals: ['get', 'ai-runner.prompt-templates', templates[0]._id], values: {} },
      templates[0],
      80
    );
    expect(detailOutput).toContain('AREA, FOCUS');
    expect(detailOutput).toContain('review, security');
    expect(detailOutput).toContain('Content:\nReview <AREA>\nFocus on\t<FOCUS> [32m');
    expect(detailOutput).not.toContain('\u001b');

    const createOutput = renderAiRunnerHuman(
      { positionals: ['create', 'ai-runner.prompt-templates'], values: {} },
      templates[1],
      40
    );
    expect(createOutput).toContain('Simple');
    expect(createOutput).toContain('—');
    expect(createOutput).toContain('Content:\nRun tests and summarize.\n');

    const deleteOutput = renderAiRunnerHuman(
      {
        positionals: ['run', 'ai-runner.prompt-templates', 'delete', templates[0]._id],
        values: {},
      },
      { id: templates[0]._id, deleted: true },
      80
    );
    expect(deleteOutput).toContain(templates[0]._id);
    expect(deleteOutput).toContain('Yes');

    const fallback = renderAiRunnerHuman(
      { positionals: ['get', 'ai-runner.prompt-templates', templates[0]._id], values: {} },
      { unexpected: true },
      80
    );
    expect(fallback).toContain('unexpected');
  });

  it('suggests ai-runner.prompt-templates for shorthand and mistyped commands', () => {
    expect(getCliCommandSuggestions(['templates'])).toContain(
      'servermon list ai-runner.prompt-templates'
    );
    expect(getCliCommandSuggestions(['prompt-templates'])).toContain(
      'servermon list ai-runner.prompt-templates'
    );
    expect(getCliCommandSuggestions(['prompt-templtes'])).toContain(
      'servermon list ai-runner.prompt-templates'
    );
  });
});
