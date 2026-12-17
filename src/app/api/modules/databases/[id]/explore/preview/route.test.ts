// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';
import { DatabaseFault } from '@/lib/databases/runtime';
import { executePreview } from '@/lib/databases/preview';
import { remoteDatabase, connectedNodes } from '@/lib/databases/gateway';
import { databaseActor } from '@/lib/databases/auth';
import { authorizeNode } from '@/lib/databases/management';

vi.mock('@/lib/databases/auth', () => ({ databaseActor: vi.fn() }));
vi.mock('@/lib/databases/management', () => ({ authorizeNode: vi.fn() }));
vi.mock('@/lib/databases/gateway', () => ({ remoteDatabase: vi.fn(), connectedNodes: vi.fn() }));
vi.mock('@/lib/databases/preview', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/databases/preview')>()),
  executePreview: vi.fn(),
}));

const id = 'a'.repeat(24),
  node = 'b'.repeat(24),
  actor = 'c'.repeat(24);
const result = {
  database: 'appdb',
  engine: 'mongo',
  tables: [{ name: 'documents' }],
  rows: [],
  more: false,
} as const;
function browse(body: unknown = {}, target = node) {
  return POST(
    new Request(
      'https://admin.example.org/api/modules/databases/' + id + '/explore/preview?nodeId=' + target,
      { method: 'POST', body: JSON.stringify(body) }
    ),
    { params: Promise.resolve({ id }) }
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(databaseActor).mockResolvedValue(actor);
  vi.mocked(connectedNodes).mockReturnValue([node]);
  vi.mocked(authorizeNode).mockResolvedValue(true);
  vi.mocked(remoteDatabase).mockResolvedValue(result);
});
afterEach(() => vi.unstubAllEnvs());

it('requires admin login and the existing explorer permission', async () => {
  vi.mocked(databaseActor).mockRejectedValueOnce(new DatabaseFault('Sign in required', 401));
  expect((await browse()).status).toBe(401);
  vi.stubEnv('SERVERMON_DATABASE_ACCESS', JSON.stringify({ [actor]: ['view'] }));
  expect((await browse()).status).toBe(403);
  expect(remoteDatabase).not.toHaveBeenCalled();
});
it('checks the selected node and never falls back to a local database', async () => {
  vi.mocked(authorizeNode).mockResolvedValue(false);
  expect((await browse()).status).toBe(503);
  expect((await browse({}, node + '&nodeId=hub')).status).toBe(400);
  expect((await browse({}, '')).status).toBe(400);
  expect(remoteDatabase).not.toHaveBeenCalled();
  expect(executePreview).not.toHaveBeenCalled();
});
it('limits requests to fixed catalog and row previews', async () => {
  for (const body of [
    { sql: 'select 1' },
    { actor },
    { offset: -1 },
    { offset: 10001 },
    { table: { name: "a'b" } },
    { table: { name: 'sample', namespace: 'pg;sql' } },
    { table: { name: 'sample', filter: {} } },
  ]) {
    expect((await browse(body)).status).toBe(400);
  }
  expect(remoteDatabase).not.toHaveBeenCalled();
});
it('binds the request to the admin, instance and host and prohibits caching', async () => {
  const res = await browse();
  expect(remoteDatabase).toHaveBeenCalledWith(node, {
    preview: { id, actor, request: { offset: 0 } },
  });
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(await res.json()).toEqual(result);
  vi.mocked(executePreview).mockResolvedValue({
    ...result,
    rows: [],
    tables: [{ name: 'sample' }],
  });
  expect((await browse({}, 'hub')).status).toBe(200);
  expect(executePreview).toHaveBeenCalledWith({ id, actor, request: { offset: 0 } }, 'local');
});
it('rejects oversized or unexpected response fields and hides remote diagnostics', async () => {
  for (const raw of [
    { ...result, password: 'private' },
    { ...result, rows: ['x'.repeat(3000)] },
  ]) {
    vi.mocked(remoteDatabase).mockResolvedValueOnce(raw);
    expect((await browse()).status).toBe(502);
  }
  vi.mocked(remoteDatabase).mockRejectedValueOnce(new Error('private'));
  const res = await browse();
  expect(res.status).toBe(503);
  expect(await res.text()).not.toContain('private');
});
