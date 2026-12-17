// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { queryApplication, type EngineInput } from './engine';
import { previewEngine } from './previewEngine';

vi.mock('./engine', () => ({ queryApplication: vi.fn() }));
const query = vi.mocked(queryApplication);
const engine = (templateId: EngineInput['templateId']) =>
  ({ templateId, databaseName: 'appdb' }) as EngineInput;
const hex = (text: string) => Buffer.from(text).toString('hex');
beforeEach(() => {
  query.mockReset();
});

it('refuses system collections, catalog schemas and client metacharacters before making a query', async () => {
  for (const table of [
    { name: 'x', namespace: 'pg_catalog' },
    { name: 'x', namespace: 'information_schema' },
    { name: 'sample; DROP TABLE sample', namespace: 'public' },
    { name: 'x', namespace: 'public"' },
  ]) {
    await expect(previewEngine(engine('postgres'), { offset: 0, table })).rejects.toThrow();
  }
  await expect(
    previewEngine(engine('mongo'), { offset: 0, table: { name: 'system.users' } })
  ).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
});
it('validates MySQL catalog column names before building the row query', async () => {
  query.mockResolvedValueOnce(hex('invalid`column'));
  await expect(
    previewEngine(engine('mysql'), { offset: 0, table: { name: 'items' } })
  ).rejects.toThrow();
  expect(query).toHaveBeenCalledTimes(1);
});
it('passes the MongoDB collection name over stdin and truncates oversized rows', async () => {
  query.mockResolvedValueOnce(hex('x'.repeat(1025)));
  const result = await previewEngine(engine('mongo'), {
    table: { name: 'example.orders' },
    offset: 0,
  });
  expect(query.mock.calls[0][1]).not.toContain('example.orders');
  expect(query.mock.calls[0][2]).toBe('example.orders');
  expect(result.rows).toEqual(['x'.repeat(1024) + '…']);
});
