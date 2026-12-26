/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import {
  CliError,
  findCliAction,
  getCliActionSuggestions,
  getCliCommandSuggestions,
  getCliResourceSuggestions,
} from '../lib/cli/contract';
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

  it('adds exampleInput and usages when describing ai-runner.autoflows actions', () => {
    const described = describeRunnerResources([
      {
        name: 'ai-runner.autoflows',
        description: 'AI Runner multi-step AutoFlows',
        actions: [
          { name: 'list', scope: 'read', description: 'List recent AutoFlows' },
          { name: 'get', scope: 'read', description: 'Read an AutoFlow', idField: 'id' },
          { name: 'create', scope: 'write', description: 'Save a draft AutoFlow' },
          { name: 'update', scope: 'write', description: 'Update an AutoFlow', idField: 'id' },
          {
            name: 'launch',
            scope: 'execute',
            description: 'Create and immediately start an AutoFlow',
            confirmation: true,
          },
          {
            name: 'start',
            scope: 'execute',
            description: 'Start an existing AutoFlow',
            idField: 'id',
            confirmation: true,
          },
          { name: 'cancel', scope: 'execute', description: 'Cancel an AutoFlow', idField: 'id' },
        ],
      },
    ]);

    expect(described[0].actions[2]).toMatchObject({
      name: 'create',
      usage: 'servermon create ai-runner.autoflows --input FILE',
      exampleInput: {
        name: 'Review changes',
        mode: 'sequential',
        continueOnFailure: false,
      },
    });
    expect(described[0].actions[3]).toMatchObject({
      name: 'update',
      usage: 'servermon update ai-runner.autoflows ID --input FILE',
      exampleInput: {
        name: 'Review changes',
        continueOnFailure: true,
      },
    });
    expect(described[0].actions[4]).toMatchObject({
      name: 'launch',
      usage: 'servermon run ai-runner.autoflows launch --input FILE -y',
      exampleInput: {
        name: 'Review changes',
        mode: 'sequential',
      },
    });
    expect(described[0].actions[5]).toMatchObject({
      name: 'start',
      usage: 'servermon run ai-runner.autoflows start ID -y',
    });
    expect(described[0].actions[7]).toMatchObject({
      name: 'wait',
      usage: 'servermon run ai-runner.autoflows wait ID [--timeout SECONDS]',
    });
  });

  it('validates positional IDs, input, and confirmation for ai-runner.autoflows', async () => {
    await expect(
      invokeAiRunner(
        { positionals: ['run', 'ai-runner.autoflows', 'wait'], values: {} },
        'ai-runner.autoflows',
        'wait'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('target ID'),
      fields: ['servermon run ai-runner.autoflows wait ID [--timeout SECONDS]'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        { positionals: ['run', 'ai-runner.autoflows', 'launch'], values: { yes: true } },
        'ai-runner.autoflows',
        'launch'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('--input FILE'),
      fields: ['servermon run ai-runner.autoflows launch --input FILE -y'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        { positionals: ['run', 'ai-runner.autoflows', 'launch'], values: { input: '-' } },
        'ai-runner.autoflows',
        'launch'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('-y'),
      fields: ['servermon run ai-runner.autoflows launch --input FILE -y'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        { positionals: ['run', 'ai-runner.autoflows', 'start'], values: { yes: true } },
        'ai-runner.autoflows',
        'start'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('target ID'),
      fields: ['servermon run ai-runner.autoflows start ID -y'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.autoflows', 'start', 'a'.repeat(24)],
          values: {},
        },
        'ai-runner.autoflows',
        'start',
        'a'.repeat(24)
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('-y'),
      fields: ['servermon run ai-runner.autoflows start ID -y'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        { positionals: ['run', 'ai-runner.autoflows', 'cancel'], values: {} },
        'ai-runner.autoflows',
        'cancel'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('target ID'),
      fields: ['servermon run ai-runner.autoflows cancel ID'],
    } satisfies Partial<CliError>);
  });

  it('renders ai-runner.autoflows list and detail views cleanly', () => {
    const flows = [
      {
        _id: '507f1f77bcf86cd799439031',
        name: 'Review\u001b[31m',
        description: 'Run review checks',
        mode: 'sequential',
        status: 'failed',
        continueOnFailure: true,
        items: [
          {
            name: 'Summarize',
            status: 'completed',
            timeout: 15,
            runId: '507f1f77bcf86cd799439041',
          },
          {
            name: 'Audit\u001b[32m',
            status: 'failed',
            timeout: 30,
            lastError: 'Timed out',
          },
        ],
        startedAt: '2026-12-21T10:00:00.000Z',
        finishedAt: '2026-12-21T10:20:00.000Z',
        createdAt: '2026-12-21T09:55:00.000Z',
        updatedAt: '2026-12-21T10:20:00.000Z',
      },
      {
        _id: '507f1f77bcf86cd799439032',
        name: 'Draft Flow',
        mode: 'parallel',
        status: 'draft',
        continueOnFailure: false,
        items: [],
      },
    ];

    const listOutput = renderAiRunnerHuman(
      { positionals: ['list', 'ai-runner.autoflows'], values: {} },
      flows,
      120
    );
    expect(listOutput).toContain('Failed');
    expect(listOutput).toContain('Sequential');
    expect(listOutput).toContain('1/2 done, 1 failed');
    expect(listOutput).toContain('Continue');
    expect(listOutput).toContain('Draft');
    expect(listOutput).toContain('Parallel');
    expect(listOutput).toContain('Stop');
    expect(listOutput).toContain('—');
    expect(listOutput).not.toContain('\u001b');
    expect(listOutput).not.toContain('continueOnFailure');
    expect(listOutput.split('\n').every((line: string) => line.length <= 120)).toBe(true);

    const emptyList = renderAiRunnerHuman(
      { positionals: ['list', 'ai-runner.autoflows'], values: {} },
      [],
      80
    );
    expect(emptyList).toBe('(no results)\n');

    const detailOutput = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.autoflows', 'wait', flows[0]._id], values: {} },
      { ...flows[0], timedOut: true },
      120
    );
    expect(detailOutput).toContain('Run review checks');
    expect(detailOutput).toContain('1/2 done, 1 failed');
    expect(detailOutput).toContain('timedOut');
    expect(detailOutput).toContain('Yes');
    expect(detailOutput).toContain('Steps:');
    expect(detailOutput).toContain('15m');
    expect(detailOutput).toContain('30m');
    expect(detailOutput).toContain('507f1f77bcf86cd799439041');
    expect(detailOutput).toContain('Timed out');
    expect(detailOutput).not.toContain('\u001b');
    expect(detailOutput.split('\n').every((line: string) => line.length <= 120)).toBe(true);

    const wrappedDetail = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.autoflows', 'wait', flows[0]._id], values: {} },
      { ...flows[0], timedOut: true },
      80
    );
    expect(wrappedDetail.split('\n').every((line: string) => line.length <= 80)).toBe(true);

    const draftOutput = renderAiRunnerHuman(
      { positionals: ['create', 'ai-runner.autoflows'], values: {} },
      flows[1],
      40
    );
    expect(draftOutput).toContain('Steps: None');
    expect(draftOutput).toContain('Draft');
    expect(draftOutput.split('\n').every((line: string) => line.length <= 40)).toBe(true);

    const fallback = renderAiRunnerHuman(
      { positionals: ['get', 'ai-runner.autoflows', flows[0]._id], values: {} },
      { unexpected: true },
      80
    );
    expect(fallback).toContain('unexpected');

    const activeFlowOutput = renderAiRunnerHuman(
      { positionals: ['list', 'ai-runner.autoflows'], values: {} },
      [
        {
          _id: '507f1f77bcf86cd799439033',
          name: 'Active Flow',
          mode: 'sequential',
          status: 'running',
          continueOnFailure: true,
          items: [
            { name: 'Step 1', status: 'completed', timeout: 10 },
            { name: 'Step 2', status: 'running', timeout: 10 },
            { name: 'Step 3', status: 'canceled', timeout: 10 },
            { name: 'Step 4', status: 'skipped', timeout: 10 },
          ],
        },
      ],
      140
    );
    expect(activeFlowOutput).toContain('1/4 done, 1 running, 1 canceled, 1 skipped');
  });

  it('suggests ai-runner.autoflows for shorthand and mistyped commands', () => {
    expect(getCliCommandSuggestions(['autoflows'])).toContain('servermon list ai-runner.autoflows');
    expect(getCliCommandSuggestions(['autoflow'])).toContain('servermon list ai-runner.autoflows');
    expect(getCliCommandSuggestions(['autofolws'])).toContain('servermon list ai-runner.autoflows');
    expect(getCliCommandSuggestions(['launch', 'autoflow'])).toContain(
      'servermon run ai-runner.autoflows launch --input FILE -y'
    );
    expect(getCliCommandSuggestions(['start', 'autoflow'])).toContain(
      'servermon run ai-runner.autoflows start ID -y'
    );
    expect(getCliCommandSuggestions(['cancel', 'autoflow'])).toContain(
      'servermon run ai-runner.autoflows cancel ID'
    );
    expect(getCliCommandSuggestions(['wait', 'autoflow'])[0]).toBe(
      'servermon run ai-runner.autoflows wait ID [--timeout SECONDS]'
    );
    expect(getCliResourceSuggestions('autoflow', 'run', ['wait'])).toContain(
      'servermon run ai-runner.autoflows wait ID [--timeout SECONDS]'
    );
    expect(getCliActionSuggestions('wate', 'ai-runner.autoflows')).toContain(
      'servermon run ai-runner.autoflows wait ID [--timeout SECONDS]'
    );
  });

  it('adds exampleInput and usages when describing ai-runner.profiles actions', () => {
    const described = describeRunnerResources([
      {
        name: 'ai-runner.profiles',
        description: 'AI Runner agent profiles',
        actions: [
          { name: 'list', scope: 'read', description: 'List agent profiles' },
          { name: 'get', scope: 'read', description: 'Read profile metadata', idField: 'id' },
          { name: 'details', scope: 'execute', description: 'Read full profile', idField: 'id' },
          { name: 'create', scope: 'write', description: 'Create a profile' },
          { name: 'update', scope: 'write', description: 'Update a profile', idField: 'id' },
          { name: 'lock', scope: 'write', description: 'Lock or unlock a profile', idField: 'id' },
          {
            name: 'delete',
            scope: 'write',
            description: 'Delete a profile',
            idField: 'id',
            confirmation: true,
          },
          { name: 'validate', scope: 'read', description: 'Validate template' },
          {
            name: 'validate-saved',
            scope: 'read',
            description: 'Validate a saved profile',
            idField: 'id',
          },
          {
            name: 'test',
            scope: 'execute',
            description: 'Queue a profile test run',
            idField: 'id',
            confirmation: true,
          },
        ],
      },
    ]);

    expect(described[0].actions[3]).toMatchObject({
      name: 'create',
      usage: 'servermon create ai-runner.profiles --input FILE',
      exampleInput: {
        name: 'Claude Code',
        agentType: 'claude-code',
        invocationTemplate: 'claude -p "$PROMPT"',
      },
    });
    expect(described[0].actions[4]).toMatchObject({
      name: 'update',
      usage: 'servermon update ai-runner.profiles ID --input FILE',
      exampleInput: {
        defaultTimeout: 45,
        enabled: true,
      },
    });
    expect(described[0].actions[5]).toMatchObject({
      name: 'lock',
      usage: 'servermon run ai-runner.profiles lock ID --input FILE',
      exampleInput: {
        locked: true,
      },
    });
    expect(described[0].actions[7]).toMatchObject({
      name: 'validate',
      usage: 'servermon run ai-runner.profiles validate --input FILE',
      exampleInput: {
        invocationTemplate: 'claude -p "$PROMPT"',
        shell: '/bin/bash',
      },
    });
  });

  it('requires --input with an actionable usage hint for ai-runner.profiles lock', async () => {
    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.profiles', 'lock', '507f1f77bcf86cd799439051'],
          values: {},
        },
        'ai-runner.profiles',
        'lock',
        '507f1f77bcf86cd799439051'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('--input FILE'),
      fields: ['servermon run ai-runner.profiles lock ID --input FILE'],
    } satisfies Partial<CliError>);
  });

  it('renders readable views for ai-runner.profiles list, get, details, delete, and validate', () => {
    const profiles = [
      {
        _id: '507f1f77bcf86cd799439051',
        name: 'Claude\u001b[31m Prod',
        slug: 'claude-prod',
        agentType: 'claude-code',
        defaultTimeout: 30,
        maxTimeout: 60,
        shell: '/bin/bash',
        requiresTTY: false,
        runAsUser: 'agent',
        runAsUserAuthMode: 'passwordless-sudo',
        environmentKeys: ['ANTHROPIC_API_KEY', 'NODE_ENV'],
        enabled: true,
        locked: true,
        lockedAt: '2026-12-22T01:00:00.000Z',
        lockedUntil: '2026-12-22T05:00:00.000Z',
        icon: 'data:image/png;base64,AAAA',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-22T01:00:00.000Z',
      },
      {
        _id: '507f1f77bcf86cd799439052',
        name: 'Local Aider',
        slug: 'local-aider',
        agentType: 'aider',
        defaultTimeout: 15,
        maxTimeout: 30,
        shell: '/bin/sh',
        requiresTTY: true,
        environmentKeys: [],
        enabled: false,
        locked: false,
        createdAt: '2026-12-02T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
    ];

    const listOutput = renderAiRunnerHuman(
      { positionals: ['list', 'ai-runner.profiles'], values: {} },
      profiles,
      130
    );
    expect(listOutput).toContain('Claude Code');
    expect(listOutput).toContain('Enabled (Locked)');
    expect(listOutput).toContain('Disabled');
    expect(listOutput).toContain('30m / 60m');
    expect(listOutput).not.toContain('\u001b');
    expect(listOutput).not.toContain('["ANTHROPIC_API_KEY"');
    expect(listOutput.split('\n').every((line: string) => line.length <= 130)).toBe(true);

    expect(
      renderAiRunnerHuman({ positionals: ['list', 'ai-runner.profiles'], values: {} }, [], 80)
    ).toBe('(no results)\n');

    const getOutput = renderAiRunnerHuman(
      { positionals: ['get', 'ai-runner.profiles', profiles[0]._id], values: {} },
      profiles[0],
      100
    );
    expect(getOutput).toContain('agent (passwordless-sudo)');
    expect(getOutput).toContain('ANTHROPIC_API_KEY, NODE_ENV');
    expect(getOutput).toContain('Custom');
    expect(getOutput).not.toContain('data:image/png;base64');
    expect(getOutput).toContain('2026-12-22T05:00:00.000Z');
    expect(getOutput.split('\n').every((line: string) => line.length <= 100)).toBe(true);

    const detailsOutput = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.profiles', 'details', profiles[0]._id], values: {} },
      {
        ...profiles[0],
        invocationTemplate: 'claude -p "$PROMPT"\u001b[32m',
        env: { NODE_ENV: 'production', LOG_LEVEL: 'info\u001b[31m' },
      },
      100
    );
    expect(detailsOutput).toContain('Invocation template:');
    expect(detailsOutput).toContain('claude -p "$PROMPT"');
    expect(detailsOutput).toContain('Environment:');
    expect(detailsOutput).toContain('LOG_LEVEL');
    expect(detailsOutput).toContain('NODE_ENV');
    expect(detailsOutput).not.toContain('\u001b');
    expect(detailsOutput).not.toContain('{"NODE_ENV"');

    const detailsEmptyEnv = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.profiles', 'details', profiles[1]._id], values: {} },
      {
        ...profiles[1],
        invocationTemplate: 'aider --message "$PROMPT"',
        env: {},
      },
      40
    );
    expect(detailsEmptyEnv).toContain('Environment: None');
    expect(detailsEmptyEnv.split('\n').every((line: string) => line.length <= 40)).toBe(true);

    const deleteOutput = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.profiles', 'delete', profiles[0]._id], values: {} },
      { id: profiles[0]._id, deleted: true },
      80
    );
    expect(deleteOutput).toContain(profiles[0]._id);
    expect(deleteOutput).toContain('Yes');

    const invalidOutput = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.profiles', 'validate'], values: {} },
      {
        valid: false,
        errors: ['Invocation template must include the $PROMPT placeholder\u001b[31m'],
        warnings: ['Template does not reference $WORKING_DIR'],
        previewCommand: 'claude --dry-run\u001b[33m',
      },
      100
    );
    expect(invalidOutput).toContain('Invalid');
    expect(invalidOutput).toContain('Errors:');
    expect(invalidOutput).toContain('Warnings:');
    expect(invalidOutput).toContain('Preview command:');
    expect(invalidOutput).toContain('claude --dry-run');
    expect(invalidOutput).not.toContain('\u001b');
    expect(invalidOutput).not.toContain('["Invocation');

    const validSavedOutput = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.profiles', 'validate-saved', profiles[0]._id], values: {} },
      { valid: true, errors: [], warnings: [] },
      80
    );
    expect(validSavedOutput).toContain('Valid');
    expect(validSavedOutput).not.toContain('Errors:');
    expect(validSavedOutput).not.toContain('Warnings:');
    expect(validSavedOutput).not.toContain('Preview command:');

    const fallback = renderAiRunnerHuman(
      { positionals: ['get', 'ai-runner.profiles', profiles[0]._id], values: {} },
      { unexpected: true },
      80
    );
    expect(fallback).toContain('unexpected');
  });

  it('suggests ai-runner.profiles for shorthand and mistyped commands', () => {
    expect(getCliCommandSuggestions(['profiles'])).toContain('servermon list ai-runner.profiles');
    expect(getCliCommandSuggestions(['proflie'])).toContain('servermon list ai-runner.profiles');
    expect(getCliCommandSuggestions(['lock', 'profile'])).toContain(
      'servermon run ai-runner.profiles lock ID --input FILE'
    );
    expect(getCliCommandSuggestions(['validate', 'profile'])).toContain(
      'servermon run ai-runner.profiles validate --input FILE'
    );
    expect(getCliCommandSuggestions(['test', 'profile'])).toContain(
      'servermon run ai-runner.profiles test ID -y'
    );
  });

  it('adds usage and valid exampleInput when describing ai-runner.attachments', () => {
    const described = describeRunnerResources([
      {
        name: 'ai-runner.attachments',
        description: 'Temporary AI Runner prompt attachments',
        actions: [
          {
            name: 'upload',
            scope: 'write',
            description: 'Upload base64 files and return server attachment references',
          },
        ],
      },
    ]);

    const upload = described[0].actions[0] as {
      name: string;
      usage: string;
      exampleInput?: {
        files: Array<{ name: string; contentType: string; size: number; data: string }>;
      };
    };
    expect(upload.name).toBe('upload');
    expect(upload.usage).toBe('servermon run ai-runner.attachments upload --file PATH');
    expect(upload.exampleInput?.files).toHaveLength(1);
    const exampleFile = upload.exampleInput!.files[0];
    expect(Buffer.from(exampleFile.data, 'base64').byteLength).toBe(exampleFile.size);
  });

  it('validates file flags, positional ids, limits, and unreadable paths for ai-runner.attachments', async () => {
    await expect(
      invokeAiRunner(
        { positionals: ['run', 'ai-runner.attachments', 'upload'], values: {} },
        'ai-runner.attachments',
        'upload'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('--file PATH'),
      fields: ['servermon run ai-runner.attachments upload --file PATH'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.attachments', 'upload'],
          values: { file: ['/tmp/example.txt'], input: 'payload.json' },
        },
        'ai-runner.attachments',
        'upload'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('--file alone'),
      fields: ['servermon run ai-runner.attachments upload --file PATH'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.attachments', 'upload', 'extra-id'],
          values: {},
        },
        'ai-runner.attachments',
        'upload',
        'extra-id'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('positional identifier'),
      fields: ['servermon run ai-runner.attachments upload --file PATH'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.attachments', 'upload'],
          values: { file: Array.from({ length: 9 }, (_, index) => `/tmp/file-${index}.txt`) },
        },
        'ai-runner.attachments',
        'upload'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('received 9'),
      fields: ['servermon run ai-runner.attachments upload --file PATH'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        {
          positionals: ['run', 'ai-runner.attachments', 'upload'],
          values: { file: ['/tmp/nonexistent-servermon-cli-attachment-\u001b[31m.txt'] },
        },
        'ai-runner.attachments',
        'upload'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('nonexistent-servermon-cli-attachment'),
      fields: ['servermon run ai-runner.attachments upload --file PATH'],
    } satisfies Partial<CliError>);
  });

  it('renders ai-runner.attachments upload output cleanly', () => {
    const output = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.attachments', 'upload'], values: {} },
      {
        attachments: [
          {
            name: 'report\u001b[31m.txt',
            size: 2048,
            contentType: 'text/plain',
            path: '/tmp/servermon-ai-runner-attachments/abc-report.txt',
          },
          {
            name: 'image.png',
            size: 512,
            contentType: null,
            path: '/tmp/servermon-ai-runner-attachments/def-image.png',
          },
        ],
      },
      100
    );

    expect(output).toContain('Uploaded 2 attachments (2.5 KiB total):');
    expect(output).toContain('2.0 KiB');
    expect(output).toContain('512 B');
    expect(output).toContain('text/plain');
    expect(output).toContain('—');
    expect(output).not.toContain('\u001b');
    expect(output).not.toContain('[{"name"');
    expect(output.split('\n').every((line: string) => line.length <= 100)).toBe(true);

    const single = renderAiRunnerHuman(
      { positionals: ['run', 'ai-runner.attachments', 'upload'], values: {} },
      {
        attachments: [
          {
            name: 'note.md',
            size: 100,
            contentType: 'text/markdown',
            path: '/tmp/note.md',
          },
        ],
      },
      40
    );
    expect(single).toContain('Uploaded 1 attachment (100 B total):');
    expect(single.split('\n').every((line: string) => line.length <= 40)).toBe(true);

    expect(
      renderAiRunnerHuman(
        { positionals: ['run', 'ai-runner.attachments', 'upload'], values: {} },
        { attachments: [] },
        80
      )
    ).toBe('(no attachments uploaded)\n');

    expect(
      renderAiRunnerHuman(
        { positionals: ['run', 'ai-runner.attachments', 'upload'], values: {} },
        { unexpected: true },
        80
      )
    ).toContain('unexpected');
  });

  it('suggests ai-runner.attachments for shorthand and mistyped commands', () => {
    expect(getCliCommandSuggestions(['attachments'])).toContain(
      'servermon run ai-runner.attachments upload --file PATH'
    );
    expect(getCliCommandSuggestions(['upload', 'attachment'])).toContain(
      'servermon run ai-runner.attachments upload --file PATH'
    );
    expect(getCliCommandSuggestions(['attachmnts'])).toContain(
      'servermon run ai-runner.attachments upload --file PATH'
    );
  });
});

describe('ai-runner.settings CLI', () => {
  it('adds exampleInput for ai-runner.settings update during discovery', () => {
    const described = describeRunnerResources([
      {
        name: 'ai-runner.settings',
        description: 'AI Runner global configuration',
        actions: [
          { name: 'get', scope: 'read' },
          { name: 'update', scope: 'write' },
        ],
      },
    ]);
    const updateAction = described[0].actions.find((action) => action.name === 'update');
    expect(updateAction).toMatchObject({
      usage: 'servermon update ai-runner.settings --input FILE',
      exampleInput: {
        schedulesGloballyEnabled: true,
        autoflowMode: 'sequential',
        maxConcurrentRuns: 3,
      },
    });
    const example = updateAction?.exampleInput;
    const action = findCliAction('ai-runner.settings', 'update');
    expect(action.schema.safeParse(example).success).toBe(true);
  });

  it('validates ai-runner.settings positional identifiers and missing input', async () => {
    await expect(
      invokeAiRunner(
        { positionals: ['get', 'ai-runner.settings', 'extra'], values: {} },
        'ai-runner.settings',
        'get',
        'extra'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('positional identifier'),
      fields: ['servermon get ai-runner.settings'],
    } satisfies Partial<CliError>);

    await expect(
      invokeAiRunner(
        { positionals: ['update', 'ai-runner.settings'], values: {} },
        'ai-runner.settings',
        'update'
      )
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('--input FILE'),
      fields: ['servermon update ai-runner.settings --input FILE'],
    } satisfies Partial<CliError>);
  });

  it('renders ai-runner.settings get and update output cleanly', () => {
    const defaultsOutput = renderAiRunnerHuman(
      { positionals: ['get', 'ai-runner.settings'], values: {} },
      {
        schedulesGloballyEnabled: true,
        autoflowMode: 'sequential',
        artifactBaseDir: '/var/lib/servermon/ai-runner/artifacts',
        maxConcurrentRuns: 3,
        historyRetentionDays: 90,
        mongoRetentionDays: 30,
        artifactRetentionDays: 90,
        defaultArtifactBaseDir: '/var/lib/servermon/ai-runner/artifacts',
        defaultMaxConcurrentRuns: 3,
        defaultHistoryRetentionDays: 90,
        defaultMongoRetentionDays: 30,
        defaultArtifactRetentionDays: 90,
        updatedAt: '2026-12-26T10:00:00.000Z',
      },
      100
    );

    expect(defaultsOutput).toContain('Enabled');
    expect(defaultsOutput).toContain('Sequential');
    expect(defaultsOutput).toContain('3 (default)');
    expect(defaultsOutput).toContain('/var/lib/servermon/ai-runner/artifacts (default)');
    expect(defaultsOutput).toContain('90 days (default)');
    expect(defaultsOutput).toContain('30 days (default)');
    expect(defaultsOutput).toContain('2026-12-26T10:00:00.000Z');
    expect(defaultsOutput).not.toContain('defaultMaxConcurrentRuns');
    expect(defaultsOutput.split('\n').every((line: string) => line.length <= 100)).toBe(true);

    const overriddenOutput = renderAiRunnerHuman(
      { positionals: ['update', 'ai-runner.settings'], values: {} },
      {
        schedulesGloballyEnabled: false,
        autoflowMode: 'parallel',
        artifactBaseDir: '/custom/\u001b[31martifacts',
        maxConcurrentRuns: 5,
        historyRetentionDays: 1,
        mongoRetentionDays: 14,
        artifactRetentionDays: 60,
        defaultArtifactBaseDir: '/var/lib/servermon/ai-runner/artifacts',
        defaultMaxConcurrentRuns: 3,
        defaultHistoryRetentionDays: 90,
        defaultMongoRetentionDays: 30,
        defaultArtifactRetentionDays: 90,
      },
      50
    );

    expect(overriddenOutput).toContain('Disabled');
    expect(overriddenOutput).toContain('Parallel');
    expect(overriddenOutput).toContain('5 (default: 3)');
    expect(overriddenOutput).toContain('1 day (default: 90 days)');
    expect(overriddenOutput).toContain('14 days (default: 30 days)');
    expect(overriddenOutput).toContain('60 days (default: 90 days)');
    expect(overriddenOutput).toContain('—');
    expect(overriddenOutput).not.toContain('\u001b');
    expect(overriddenOutput.split('\n').every((line: string) => line.length <= 50)).toBe(true);

    expect(
      renderAiRunnerHuman(
        { positionals: ['get', 'ai-runner.settings'], values: {} },
        { unexpected: true },
        80
      )
    ).toContain('unexpected');
  });

  it('suggests ai-runner.settings for shorthand and mistyped commands', () => {
    expect(getCliCommandSuggestions(['settings'])).toContain('servermon get ai-runner.settings');
    expect(getCliCommandSuggestions(['update', 'settings'])).toContain(
      'servermon update ai-runner.settings --input FILE'
    );
    expect(getCliCommandSuggestions(['ai-runner', 'setings'])).toContain(
      'servermon get ai-runner.settings'
    );
  });
});
