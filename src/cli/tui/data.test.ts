/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getViews, readPage, readRecord, type DashboardView } from './data';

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
  it('shows views for available read actions only', () => {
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
    ).toEqual<DashboardView[]>(['fleet', 'runs']);
  });

  it('uses saved credentials to paginate fleet nodes and read node details', async () => {
    const node = { slug: 'web-1', name: 'Web 1', status: 'online', lastSeen: null, metrics: null };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply([node], 'page-3'))
      .mockResolvedValueOnce(reply(node));
    vi.stubGlobal('fetch', fetch);
    const signal = new AbortController().signal;
    const page = await readPage(credentials, 'fleet', { count: 8, cursor: 'page-2' }, signal);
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
    await expect(readRecord(credentials, 'fleet', 'web-1', signal)).resolves.toMatchObject({
      title: 'Web 1',
    });
  });
});
