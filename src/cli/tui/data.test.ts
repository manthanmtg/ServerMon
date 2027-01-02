/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canReadSection,
  defaultSection,
  getViews,
  readPage,
  readRecord,
  type DashboardView,
} from './data';

const credentials = { server: 'http://localhost:8912', token: 'fixture-token' };

function reply(data: unknown, nextCursor?: string | null) {
  return Response.json({
    success: true,
    data,
    meta: { apiVersion: 1, requestId: 'test', nextCursor },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('TUI data', () => {
  it('shows module views for available read actions only', () => {
    expect(
      getViews({
        resources: [
          { name: 'system', description: 'system', actions: [{ name: 'reboot' }] },
          { name: 'fleet.nodes', description: 'fleet', actions: [{ name: 'list' }] },
          {
            name: 'script-runner.scripts',
            description: 'scripts',
            actions: [{ name: 'schedule' }, { name: 'update' }],
          },
          { name: 'script-runner.runs', description: 'runs', actions: [{ name: 'list' }] },
        ],
      })
    ).toEqual<DashboardView[]>(['fleet', 'scripts']);
  });

  it('keeps database pages and details on the selected target and omits secrets', async () => {
    const target = { ...credentials, databaseNode: 'fleet-01' };
    const db = {
      id: 'db',
      name: 'orders',
      templateId: 'postgres',
      version: '17',
      status: 'running',
      port: 5432,
      sslMode: 'require',
      password: 'secret-value',
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply([db]))
      .mockResolvedValueOnce(reply(db));
    vi.stubGlobal('fetch', fetch);
    const signal = new AbortController().signal;
    const rows = await readPage(target, 'databases', 'scripts', { count: 8 }, signal);
    expect(rows.rows[0].detail).toBe('postgres 17');
    const detail = await readRecord(target, 'databases', 'scripts', 'db', signal);
    expect(detail.fields).toContainEqual(['Target', 'fleet-01']);
    expect(JSON.stringify([rows, detail])).not.toContain(db.password);
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
      { node: 'fleet-01', limit: 8 },
      { node: 'fleet-01', id: 'db' },
    ]);
  });
  it('opens the Script Runner module on the section the token can read', () => {
    const catalog = {
      resources: [
        { name: 'script-runner.scripts', description: 'scripts', actions: [{ name: 'list' }] },
      ],
    };
    expect(defaultSection(catalog)).toBe('scripts');
    expect(
      defaultSection({
        resources: [
          { name: 'script-runner.runs', description: 'runs', actions: [{ name: 'list' }] },
        ],
      })
    ).toBe('runs');
    expect(canReadSection(catalog, 'runs')).toBe(false);
  });

  it('uses saved credentials to paginate fleet nodes and read node details', async () => {
    const node = { slug: 'web-1', name: 'Web 1', status: 'online', lastSeen: null, metrics: null };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply([node], 'page-3'))
      .mockResolvedValueOnce(reply(node));
    vi.stubGlobal('fetch', fetch);
    const signal = new AbortController().signal;
    const page = await readPage(
      credentials,
      'fleet',
      'scripts',
      { count: 8, cursor: 'page-2' },
      signal
    );
    expect(page).toMatchObject({
      rows: [{ id: 'web-1', title: 'Web 1', state: 'online' }],
      nextCursor: 'page-3',
    });
    expect(fetch).toHaveBeenCalledWith(
      credentials.server + '/api/cli/v1/resources/fleet.nodes/list',
      expect.objectContaining({
        body: '{"limit":8,"cursor":"page-2"}',
      })
    );
    await expect(
      readRecord(credentials, 'fleet', 'scripts', 'web-1', signal)
    ).resolves.toMatchObject({
      title: 'Web 1',
    });
  });

  it('switches between saved scripts and run history inside the Script Runner module', async () => {
    const script = {
      id: 'c16587f2-d387-4a94-a773-2d44ebe53827',
      title: 'Health check',
      folder: '   ',
      language: 'node',
      updatedAt: '2026-12-08T00:00:00Z',
    };
    const run = {
      id: 'c16587f2-d387-4a94-a773-2d44ebe53828',
      title: 'Health check',
      status: 'timed_out',
      language: 'bash',
      createdAt: '2026-12-08T01:00:00Z',
      startedAt: null,
      finishedAt: null,
      exitCode: 0,
      stopRequestedAt: null,
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply([script]))
      .mockResolvedValueOnce(reply(script))
      .mockResolvedValueOnce(reply([run]))
      .mockResolvedValueOnce(reply(run));
    vi.stubGlobal('fetch', fetch);
    const signal = new AbortController().signal;
    await expect(
      readPage(credentials, 'scripts', 'scripts', { count: 12 }, signal)
    ).resolves.toMatchObject({ rows: [{ id: script.id, state: 'Node.js', detail: '—' }] });
    expect(fetch).toHaveBeenLastCalledWith(
      credentials.server + '/api/cli/v1/resources/script-runner.scripts/list',
      expect.objectContaining({ body: '{"limit":12}' })
    );
    await expect(
      readRecord(credentials, 'scripts', 'scripts', script.id, signal)
    ).resolves.toMatchObject({
      title: script.title,
      fields: [
        ['ID', script.id],
        ['Language', 'Node.js'],
        ['Folder', '—'],
        ['Updated', '2026-12-08 00:00Z'],
      ],
    });
    await expect(
      readPage(credentials, 'scripts', 'runs', { count: 12 }, signal)
    ).resolves.toMatchObject({ rows: [{ id: run.id, state: 'timed_out' }] });
    expect(fetch).toHaveBeenLastCalledWith(
      credentials.server + '/api/cli/v1/resources/script-runner.runs/list',
      expect.anything()
    );
    await expect(readRecord(credentials, 'scripts', 'runs', run.id, signal)).resolves.toEqual({
      title: run.title,
      fields: [
        ['ID', run.id],
        ['Status', 'Timed out'],
        ['Language', 'Bash'],
        ['Created', '2026-12-08 01:00Z'],
        ['Started', '—'],
        ['Finished', '—'],
        ['Exit code', '0'],
        ['Stop requested', '—'],
      ],
    });
  });
});
