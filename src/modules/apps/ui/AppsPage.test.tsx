import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AppsPage, {
  countLogicalActiveOperations,
  deriveAppsPageSummary,
  deriveAppsPageViewModels,
} from './AppsPage';

const localApp = {
  id: 'app-1',
  name: 'Inventory Portal',
  slug: 'inventory-portal',
  templateId: 'nextjs',
  sourceType: 'local',
  sourcePath: '/srv/apps/inventory-portal',
  domain: 'inventory.example.com',
  port: 3010,
  commands: {
    install: 'pnpm install --frozen-lockfile',
    build: 'pnpm build',
    start: 'pnpm start',
  },
  envVars: { OPENAI_API_KEY: 'sk-secret' },
  healthCheckPath: '/',
  tlsEnabled: true,
  status: 'running' as const,
  releases: [],
  operations: [],
};

afterEach(() => {
  window.history.replaceState(null, '', '/apps');
});

describe('AppsPage', () => {
  it('previews the current domain and submits a custom slug with explicit public access', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ apps: [localApp] })
    );
    global.fetch = fetchMock;
    render(<AppsPage />);
    await screen.findByText('Inventory Portal');
    fireEvent.click(screen.getByRole('button', { name: 'New App' }));
    const change = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    change('Template', 'static');
    change('App name', 'Team Docs');
    change('Source path', '/srv/docs');
    change('Deploy to', 'current');
    expect(screen.getByText(window.location.origin + '/apps/deployed/team-docs')).toBeVisible();
    expect(screen.getByLabelText('Access')).toHaveValue('private');
    expect(screen.queryByLabelText('Enable SSL')).toBeNull();
    expect(screen.queryByLabelText('Domain')).toBeNull();
    change('URL slug', 'guide');
    change('Access', 'public');
    fireEvent.click(screen.getByRole('button', { name: 'Create App' }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true)
    );
    const payload = JSON.parse(
      String(fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body)
    );
    expect(payload).toMatchObject({
      domain: '/apps/deployed/guide',
      visibility: 'public',
      tlsEnabled: false,
      port: 3011,
    });
  });

  it('submits a static Git subfolder and hides commands and local-only fields', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ apps: [] })
    );
    global.fetch = fetchMock;
    render(<AppsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'New App' }));
    const change = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    change('Template', 'static');
    expect(screen.getByLabelText('Source path')).toBeVisible();
    expect(screen.queryByLabelText('Install command')).toBeNull();
    expect(screen.queryByLabelText('Git subfolder (optional)')).toBeNull();
    fireEvent.click(screen.getByLabelText('Git repository'));
    change('App name', 'Docs');
    change('Domain', 'docs.example.com');
    change('Git HTTPS URL', 'https://github.com/acme/docs.git');
    change('Git subfolder (optional)', 'site/dist');
    fireEvent.click(screen.getByRole('button', { name: 'Create App' }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true)
    );
    const body = JSON.parse(
      String(fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body)
    );
    expect(body).toMatchObject({
      templateId: 'static',
      sourceType: 'git',
      gitSubfolder: 'site/dist',
    });
    expect(body.commands).toBeUndefined();
  });

  it('derives app summary counts and logical active operations without mutation', () => {
    expect(deriveAppsPageSummary([localApp])).toMatchObject({ total: 1, running: 1 });
    expect(
      countLogicalActiveOperations([
        {
          ...localApp,
          operations: [{ id: 'deploy-1', type: 'deploy', status: 'running' as const }],
        },
      ])
    ).toBe(1);
    expect(deriveAppsPageViewModels([localApp], new Set(), null, new Set())).toHaveLength(1);
  });

  it('filters the compact collection and opens app settings in the workspace', async () => {
    global.fetch = vi.fn(
      async () =>
        ({
          ok: true,
          json: async () => ({ apps: [localApp] }),
        }) as Response
    );

    render(<AppsPage />);
    await screen.findByText('Inventory Portal');

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search apps' }), {
      target: { value: 'inventory.example' },
    });
    expect(screen.getByText('1 of 1 apps')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Inventory Portal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));

    expect(screen.getByText('OPENAI_API_KEY')).toBeTruthy();
    expect(screen.queryByText('sk-secret')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show OPENAI_API_KEY' }));
    expect(screen.getByText('sk-secret')).toBeTruthy();
  });

  it('returns to the filtered list with Back and restores the last workspace tab with Forward', async () => {
    window.history.replaceState(null, '', '/apps?keep=1#list');
    global.fetch = vi.fn(async () => Response.json({ apps: [localApp] }));
    render(<AppsPage />);
    const search = await screen.findByRole('searchbox');
    fireEvent.change(search, { target: { value: 'inventory' } });
    const actions = screen.getByRole('button', { name: 'Actions for Inventory Portal' });
    fireEvent.click(actions);
    fireEvent.click(screen.getByRole('button', { name: 'Deployment history' }));
    expect(window.location.search).toBe('?keep=1&app=app-1&tab=deployments');
    fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));
    expect(window.location.search).toBe('?keep=1&app=app-1&tab=logs');
    window.history.back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(actions).toHaveFocus();
    expect(search).toHaveValue('inventory');
    expect(window.location.search).toBe('?keep=1');
    expect(window.location.hash).toBe('#list');
    window.history.forward();
    expect(await screen.findByRole('tab', { name: 'Logs', selected: true })).toBeVisible();
    expect(global.fetch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'View runtime logs' }));
    expect(await screen.findByRole('dialog', { name: 'Runtime logs' })).toBeVisible();
    window.history.back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('searchbox')).toBeVisible();
    expect(document.body.style.overflow).not.toBe('hidden');
  });

  it('returns from configuration to the same workspace and restores the card on close', async () => {
    global.fetch = vi.fn(async () => Response.json({ apps: [localApp] }));
    render(<AppsPage />);
    const title = await screen.findByRole('button', { name: 'Open Inventory Portal workspace' });
    fireEvent.click(title);
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit configuration' }));
    expect(screen.getByRole('dialog', { name: 'Edit App' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close app form' }));
    expect(screen.getByRole('tab', { name: 'Settings', selected: true })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close Inventory Portal' }));
    await waitFor(() => expect(title).toHaveFocus());
  });

  it('opens a deep link after loading and closes it without leaving Apps', async () => {
    window.history.replaceState(null, '', '/apps?app=app-1&tab=settings&keep=1');
    global.fetch = vi.fn(async () => Response.json({ apps: [localApp] }));
    render(<AppsPage />);
    expect(await screen.findByRole('tab', { name: 'Settings', selected: true })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Show OPENAI_API_KEY' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    expect(screen.queryByText('sk-secret')).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search).toBe('?keep=1');
  });

  it('queues a deployment from the card and keeps the action locked', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ apps: [localApp] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          deployment: { operationId: 'op_queue-1', status: 'queued', phase: 'queued' },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ apps: [localApp] }),
      } as Response);

    render(<AppsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Deploy' }));

    expect(await screen.findByText('Inventory Portal deployment queued.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close Deployment logs' }));
    expect(screen.getByText('Operation queued')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Deploying…' }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('queues a rollback and updates the current release inside the same workspace', async () => {
    const previousRelease = {
      id: 'release-old',
      status: 'superseded',
      createdAt: '2026-05-06T00:00:00Z',
      logs: ['Earlier deployment succeeded'],
    };
    const currentRelease = { ...previousRelease, id: 'release-new', status: 'active' };
    const app = {
      ...localApp,
      currentReleaseId: currentRelease.id,
      releases: [previousRelease, currentRelease],
    };
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ apps: [app] }))
      .mockResolvedValueOnce(Response.json({ rollback: { operationId: 'op_rollback' } }))
      .mockResolvedValueOnce(
        Response.json({
          apps: [
            {
              ...app,
              currentReleaseId: previousRelease.id,
              releases: [
                { ...previousRelease, status: 'active' },
                { ...currentRelease, status: 'superseded' },
              ],
              operations: [
                {
                  id: 'rollback-1',
                  queueOperationId: 'op_rollback',
                  type: 'rollback',
                  status: 'succeeded',
                  title: 'Rollback',
                  step: 'Rollback completed',
                  startedAt: '2026-05-07T00:00:00Z',
                  logs: ['Previous release restored'],
                },
              ],
            },
          ],
        })
      );

    render(<AppsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Inventory Portal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deployment history' }));
    const drawer = screen.getByRole('dialog', { name: 'Inventory Portal' });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Rollback to release-old' }));

    expect(await within(drawer).findByText('Previous release restored')).toBeVisible();
    const current = within(drawer)
      .getAllByRole('listitem')
      .find((item) => within(item).queryByText('Current', { exact: true }));
    expect(current).toHaveTextContent('release-old');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/apps/app-1/rollback',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ releaseId: 'release-old' }),
      })
    );
  });
});
