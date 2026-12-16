/** @vitest-environment node */
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CreateManagedAppSchema,
  deleteManagedAppResources,
  getAppTemplate,
  mapManagedAppToDTO,
  normalizeCreateManagedAppInput,
} from './service';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('apps service helpers', () => {
  const staticApp = {
    name: 'Docs',
    templateId: 'static',
    sourceType: 'git',
    gitUrl: 'https://github.com/acme/docs.git',
    domain: 'docs.example.com',
    port: 3011,
  };

  it('reserves single-segment deployment paths, defaults to private and skips custom TLS', () => {
    const data = CreateManagedAppSchema.parse({
      ...staticApp,
      domain: '/apps/deployed/guide',
      tlsEnabled: true,
    });
    expect(normalizeCreateManagedAppInput(data)).toMatchObject({
      visibility: 'private',
      tlsEnabled: false,
    });
    for (const domain of [
      '/apps/deployed/',
      '/apps/deployed/../x',
      '/apps/deployed/team/docs',
      '/apps/deployed/-abc',
    ]) {
      expect(CreateManagedAppSchema.safeParse({ ...staticApp, domain }).success).toBe(false);
    }
    expect(CreateManagedAppSchema.safeParse({ ...staticApp, visibility: 'private' }).success).toBe(
      false
    );
  });

  it('defaults static commands and normalizes the optional Git folder', () => {
    expect(getAppTemplate('static')?.requiredCommands).toEqual([]);
    const data = CreateManagedAppSchema.parse({ ...staticApp, gitSubfolder: ' docs/dist/ ' });
    expect(normalizeCreateManagedAppInput(data)).toMatchObject({
      gitSubfolder: 'docs/dist',
      commands: { start: expect.stringContaining('nginx') },
    });
    expect(
      CreateManagedAppSchema.parse({ ...staticApp, gitSubfolder: '' }).gitSubfolder
    ).toBeUndefined();
    expect(CreateManagedAppSchema.safeParse({ ...staticApp, templateId: 'nextjs' }).success).toBe(
      false
    );
  });

  it.each(['../other', '/etc', 'docs/../app', 'docs/.git', 'a\\b', 'C:/docs'])(
    'rejects unsafe Git subfolder %s',
    (gitSubfolder) => {
      expect(CreateManagedAppSchema.safeParse({ ...staticApp, gitSubfolder }).success).toBe(false);
    }
  );

  it('normalizes create input into a nextjs managed app config', () => {
    const parsed = CreateManagedAppSchema.parse({
      name: 'LifeOS',
      sourcePath: '/srv/apps/inventory-portal',
      domain: 'app.example.com',
      port: 3010,
      commands: {
        install: 'pnpm install --frozen-lockfile',
        build: 'pnpm build',
        start: 'pnpm start',
      },
      envVars: {
        NEXT_PUBLIC_APP_URL: 'https://app.example.com',
        OPENAI_API_KEY: 'sk-test',
      },
      tlsEnabled: true,
    });

    expect(normalizeCreateManagedAppInput(parsed)).toEqual({
      name: 'LifeOS',
      slug: 'lifeos',
      templateId: 'nextjs',
      sourceType: 'local',
      sourcePath: '/srv/apps/inventory-portal',
      gitUrl: undefined,
      gitBranch: undefined,
      domain: 'app.example.com',
      port: 3010,
      commands: {
        install: 'pnpm install --frozen-lockfile',
        build: 'pnpm build',
        start: 'pnpm start',
      },
      envVars: {
        NEXT_PUBLIC_APP_URL: 'https://app.example.com',
        OPENAI_API_KEY: 'sk-test',
      },
      healthCheckPath: '/',
      tlsEnabled: true,
      status: 'draft',
      releases: [],
      operations: [],
      autoUpdate: {
        enabled: false,
        intervalMinutes: 60,
      },
    });
  });

  it('normalizes HTTPS git create input with optional auto update settings', () => {
    const parsed = CreateManagedAppSchema.parse({
      name: 'Git App',
      sourceType: 'git',
      gitUrl: 'https://github.com/acme/git-app.git',
      gitBranch: 'production',
      domain: 'git.example.com',
      port: 3011,
      commands: {
        install: 'pnpm install --frozen-lockfile',
        build: 'pnpm build',
        start: 'pnpm start',
      },
      autoUpdate: {
        enabled: true,
        intervalMinutes: 30,
      },
    });

    expect(normalizeCreateManagedAppInput(parsed)).toMatchObject({
      name: 'Git App',
      slug: 'git-app',
      sourceType: 'git',
      sourcePath: undefined,
      gitUrl: 'https://github.com/acme/git-app.git',
      gitBranch: 'production',
      autoUpdate: {
        enabled: true,
        intervalMinutes: 30,
      },
    });
  });

  it('rejects git source input without an HTTPS URL', () => {
    expect(() =>
      CreateManagedAppSchema.parse({
        name: 'Git App',
        sourceType: 'git',
        gitUrl: 'git@github.com:acme/git-app.git',
        domain: 'git.example.com',
        port: 3011,
        commands: {
          install: 'pnpm install',
          build: 'pnpm build',
          start: 'pnpm start',
        },
      })
    ).toThrow();
  });

  it('rejects empty commands and invalid domains', () => {
    expect(() =>
      CreateManagedAppSchema.parse({
        name: 'LifeOS',
        sourcePath: '/srv/lifeos',
        domain: 'not a domain',
        port: 3010,
        commands: { install: '', build: 'pnpm build', start: 'pnpm start' },
      })
    ).toThrow();
  });

  it('exposes an extensible nextjs template descriptor with detection TODOs', () => {
    expect(getAppTemplate('nextjs')).toMatchObject({
      id: 'nextjs',
      name: 'Next.js App',
      defaultHealthCheckPath: '/',
      requiredCommands: ['install', 'build', 'start'],
    });
    expect(getAppTemplate('nextjs')?.todos).toContain('Auto-detect package manager and commands');
  });

  it('maps persisted app records to DTOs with raw env vars for authenticated UI reveal', () => {
    const dto = mapManagedAppToDTO(
      {
        _id: { toString: () => 'app-id' },
        name: 'LifeOS',
        slug: 'lifeos',
        templateId: 'nextjs',
        sourceType: 'git',
        sourcePath: '/srv/lifeos',
        gitUrl: 'https://github.com/acme/lifeos.git',
        gitBranch: 'main',
        gitCurrentSha: 'abcdef123456',
        gitLastCheckedAt: new Date('2026-05-06T12:30:00.000Z'),
        gitLastUpdatedAt: new Date('2026-05-06T12:31:00.000Z'),
        domain: 'app.example.com',
        port: 3010,
        commands: { install: 'pnpm install', build: 'pnpm build', start: 'pnpm start' },
        envVars: new Map([
          ['NEXT_PUBLIC_APP_URL', 'https://app.example.com'],
          ['OPENAI_API_KEY', 'sk-secret'],
        ]),
        healthCheckPath: '/',
        tlsEnabled: true,
        status: 'running',
        currentReleaseId: '20260506-123456-789',
        releases: [
          {
            id: '20260506-123456-789',
            status: 'active',
            createdAt: new Date('2026-05-06T12:34:56.789Z'),
            logs: ['deployed'],
          },
        ],
        operations: [
          {
            id: 'op-1',
            type: 'deploy',
            status: 'succeeded',
            title: 'Manual deploy',
            step: 'Health check passed',
            startedAt: new Date('2026-05-06T12:34:00.000Z'),
            deadlineAt: new Date('2026-05-06T13:34:00.000Z'),
            completedAt: new Date('2026-05-06T12:35:00.000Z'),
            releaseId: '20260506-123456-789',
            commitSha: 'abcdef123456',
            logs: ['Creating release', 'Health check passed'],
          },
        ],
        autoUpdate: {
          enabled: true,
          intervalMinutes: 60,
          nextRunAt: new Date('2026-05-06T13:30:00.000Z'),
          lastRunAt: new Date('2026-05-06T12:30:00.000Z'),
          lastStatus: 'updated',
        },
        createdAt: new Date('2026-05-06T12:00:00.000Z'),
        updatedAt: new Date('2026-05-06T12:35:00.000Z'),
        lastDeployedAt: new Date('2026-05-06T12:35:00.000Z'),
      },
      '203.0.113.10',
      {
        available: true,
        serviceName: 'servermon-app-lifeos.service',
        activeState: 'active',
        subState: 'running',
        mainPid: 4242,
        cpuPercent: 2.5,
        memoryBytes: 134217728,
        memoryPercent: 1.25,
        uptimeSeconds: 120,
        restartCount: 1,
        checkedAt: '2026-05-06T12:36:00.000Z',
      }
    );

    expect(dto.envVars).toEqual({
      NEXT_PUBLIC_APP_URL: 'https://app.example.com',
      OPENAI_API_KEY: 'sk-secret',
    });
    expect(dto.sourceType).toBe('git');
    expect(dto.git).toMatchObject({
      url: 'https://github.com/acme/lifeos.git',
      branch: 'main',
      currentSha: 'abcdef123456',
      lastCheckedAt: '2026-05-06T12:30:00.000Z',
      lastUpdatedAt: '2026-05-06T12:31:00.000Z',
      autoUpdate: {
        enabled: true,
        intervalMinutes: 60,
        nextRunAt: '2026-05-06T13:30:00.000Z',
        lastRunAt: '2026-05-06T12:30:00.000Z',
        lastStatus: 'updated',
      },
    });
    expect(dto.tlsEnabled).toBe(true);
    expect(dto.dns?.summary).toBe('Create A record: app.example.com -> 203.0.113.10');
    expect(dto.releases[0]?.createdAt).toBe('2026-05-06T12:34:56.789Z');
    expect(dto.operations).toEqual([
      {
        id: 'op-1',
        type: 'deploy',
        status: 'succeeded',
        title: 'Manual deploy',
        step: 'Health check passed',
        startedAt: '2026-05-06T12:34:00.000Z',
        deadlineAt: '2026-05-06T13:34:00.000Z',
        completedAt: '2026-05-06T12:35:00.000Z',
        releaseId: '20260506-123456-789',
        commitSha: 'abcdef123456',
        logs: ['Creating release', 'Health check passed'],
      },
    ]);
    expect(dto.runtime).toMatchObject({
      available: true,
      serviceName: 'servermon-app-lifeos.service',
      mainPid: 4242,
      cpuPercent: 2.5,
      memoryBytes: 134217728,
    });
  });

  it('maps active v2 operations into legacy operation rows during migration', () => {
    const dto = mapManagedAppToDTO(
      {
        _id: { toString: () => 'app-id' },
        name: 'LifeOS',
        slug: 'lifeos',
        templateId: 'nextjs',
        sourceType: 'git',
        gitUrl: 'https://github.com/acme/lifeos.git',
        gitBranch: 'main',
        domain: 'app.example.com',
        port: 3010,
        commands: { install: 'pnpm install', build: 'pnpm build', start: 'pnpm start' },
        envVars: new Map(),
        healthCheckPath: '/',
        tlsEnabled: false,
        status: 'running',
        releases: [],
        operations: [],
        autoUpdate: {
          enabled: true,
          intervalMinutes: 60,
        },
      },
      undefined,
      undefined,
      [
        {
          operationId: 'op_1',
          appId: 'app-id',
          type: 'update',
          status: 'queued',
          phase: 'queued',
          title: 'Manual update',
          createdAt: new Date('2026-07-31T05:00:00.000Z'),
        },
      ]
    );

    expect(dto.operations).toEqual([
      {
        id: 'op_1',
        type: 'update',
        status: 'running',
        title: 'Manual update',
        step: 'queued',
        startedAt: '2026-07-31T05:00:00.000Z',
        deadlineAt: undefined,
        completedAt: undefined,
        releaseId: undefined,
        commitSha: undefined,
        error: undefined,
        logs: ['Operation queued in Apps worker'],
      },
    ]);
  });

  it('deletes all managed host resources for an app', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'servermon-delete-app-'));
    tempDirs.push(root);
    const appsRoot = path.join(root, 'apps');
    const systemdDir = path.join(root, 'systemd');
    const nginxAvailableDir = path.join(root, 'nginx-available');
    const nginxEnabledDir = path.join(root, 'nginx-enabled');
    const appRoot = path.join(appsRoot, 'lifeos');

    await mkdir(appRoot, { recursive: true });
    await mkdir(systemdDir, { recursive: true });
    await mkdir(nginxAvailableDir, { recursive: true });
    await mkdir(nginxEnabledDir, { recursive: true });
    await writeFile(path.join(appRoot, 'trace.txt'), 'release data', 'utf8');
    await writeFile(path.join(systemdDir, 'servermon-app-lifeos.service'), 'unit', 'utf8');
    await writeFile(path.join(nginxAvailableDir, 'app.example.com'), 'nginx', 'utf8');
    await symlink(
      path.join(nginxAvailableDir, 'app.example.com'),
      path.join(nginxEnabledDir, 'app.example.com')
    );

    const commands: string[] = [];
    const result = await deleteManagedAppResources({
      app: { slug: 'lifeos', domain: 'app.example.com', tlsEnabled: true },
      appsRoot,
      systemdDir,
      nginxAvailableDir,
      nginxEnabledDir,
      commandRunner: async ({ command }) => {
        commands.push(command);
        return { code: 0, output: `${command} ok` };
      },
    });

    expect(commands).toEqual([
      'systemctl stop servermon-app-lifeos.service',
      'systemctl disable servermon-app-lifeos.service',
      'certbot delete --cert-name app.example.com --non-interactive',
      'systemctl daemon-reload',
      'nginx -t',
      'nginx -s reload',
    ]);
    expect(result.logs).toContain('Removed managed app root');
    await expect(readFile(path.join(appRoot, 'trace.txt'), 'utf8')).rejects.toThrow();
    await expect(
      readFile(path.join(systemdDir, 'servermon-app-lifeos.service'), 'utf8')
    ).rejects.toThrow();
    await expect(
      readFile(path.join(nginxAvailableDir, 'app.example.com'), 'utf8')
    ).rejects.toThrow();
    await expect(readFile(path.join(nginxEnabledDir, 'app.example.com'), 'utf8')).rejects.toThrow();
  });
});
