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

it('rejects non-hex and odd-length hex output lines', async () => {
  query.mockResolvedValueOnce('zzzz');
  await expect(previewEngine(engine('mysql'), { offset: 0 })).rejects.toThrow('Invalid preview');

  query.mockResolvedValueOnce('abc');
  await expect(previewEngine(engine('mysql'), { offset: 0 })).rejects.toThrow('Invalid preview');
});

it('lists Postgres tables and drops invalid catalog entries', async () => {
  query.mockResolvedValueOnce(
    [
      hex(JSON.stringify({ namespace: 'public', name: 'users' })),
      hex(JSON.stringify({ namespace: 'public', name: 'bad;name' })),
    ].join('\n')
  );

  const result = await previewEngine(engine('postgres'), { offset: 0 });
  expect(result).toEqual({
    engine: 'postgres',
    database: 'appdb',
    tables: [{ namespace: 'public', name: 'users' }],
    rows: [],
    more: false,
  });
  expect(query.mock.calls[0][1]).toContain('LIMIT 51 OFFSET 0');
});

it('paginates Postgres table listings when more than 50 tables are returned', async () => {
  const lines = Array.from({ length: 51 }, (_, index) =>
    hex(JSON.stringify({ namespace: 'public', name: `table_${index}` }))
  ).join('\n');
  query.mockResolvedValueOnce(lines);

  const result = await previewEngine(engine('postgres'), { offset: 5 });
  expect(result.tables).toHaveLength(50);
  expect(result.tables[0]).toEqual({ namespace: 'public', name: 'table_0' });
  expect(result.tables[49]).toEqual({ namespace: 'public', name: 'table_49' });
  expect(result.more).toBe(true);
  expect(query.mock.calls[0][1]).toContain('LIMIT 51 OFFSET 5');
});

it('returns an empty table list for MySQL when output is empty', async () => {
  query.mockResolvedValueOnce('');

  const result = await previewEngine(engine('mysql'), { offset: 0 });
  expect(result).toEqual({
    engine: 'mysql',
    database: 'appdb',
    tables: [],
    rows: [],
    more: false,
  });
  expect(query.mock.calls[0][1]).toContain('information_schema.TABLES');
});

it('lists MongoDB collections using the requested offset and limit', async () => {
  query.mockResolvedValueOnce(hex(JSON.stringify({ name: 'orders' })));

  const result = await previewEngine(engine('mongo'), { offset: 12 });
  expect(result).toEqual({
    engine: 'mongo',
    database: 'appdb',
    tables: [{ name: 'orders' }],
    rows: [],
    more: false,
  });
  expect(query.mock.calls[0][1]).toContain('list.slice(12,63)');
  expect(query.mock.calls[0][1]).toContain("!n.startsWith('system.')");
});

it('rejects MongoDB tables with a namespace before querying', async () => {
  await expect(
    previewEngine(engine('mongo'), {
      offset: 0,
      table: { name: 'orders', namespace: 'public' },
    })
  ).rejects.toThrow('Invalid collection');
  expect(query).not.toHaveBeenCalled();
});

it('rejects Postgres tables without a namespace before querying', async () => {
  await expect(
    previewEngine(engine('postgres'), {
      offset: 0,
      table: { name: 'orders' },
    })
  ).rejects.toThrow('Invalid schema');
  expect(query).not.toHaveBeenCalled();
});

it('rejects Postgres tables when the relation check does not return 1', async () => {
  query.mockResolvedValueOnce('');

  await expect(
    previewEngine(engine('postgres'), {
      offset: 0,
      table: { name: 'orders', namespace: 'public' },
    })
  ).rejects.toThrow('Invalid table');
  expect(query).toHaveBeenCalledTimes(1);
});

it('queries Postgres rows after the relation check passes and flags overflow', async () => {
  query.mockResolvedValueOnce('1');
  query.mockResolvedValueOnce(
    Array.from({ length: 11 }, (_, index) => hex(JSON.stringify({ id: index }))).join('\n')
  );

  const result = await previewEngine(engine('postgres'), {
    offset: 10,
    table: { name: 'orders', namespace: 'public' },
  });
  expect(query).toHaveBeenCalledTimes(2);
  expect(query.mock.calls[1][1]).toContain('FROM "public"."orders" AS t LIMIT 11 OFFSET 10');
  expect(result.rows).toHaveLength(10);
  expect(result.rows[0]).toBe('{"id":0}');
  expect(result.more).toBe(true);
});

it('rejects MySQL tables with a namespace before querying', async () => {
  await expect(
    previewEngine(engine('mysql'), {
      offset: 0,
      table: { name: 'items', namespace: 'public' },
    })
  ).rejects.toThrow('Invalid table');
  expect(query).not.toHaveBeenCalled();
});

it('rejects MySQL tables with zero or more than 64 columns', async () => {
  query.mockResolvedValueOnce('');
  await expect(
    previewEngine(engine('mysql'), { offset: 0, table: { name: 'items' } })
  ).rejects.toThrow('Unsupported table');

  const tooManyColumns = Array.from({ length: 65 }, (_, index) => hex(`col_${index}`)).join('\n');
  query.mockResolvedValueOnce(tooManyColumns);
  await expect(
    previewEngine(engine('mysql'), { offset: 0, table: { name: 'items' } })
  ).rejects.toThrow('Unsupported table');
});

it('queries MySQL rows with validated column names and flags overflow', async () => {
  query.mockResolvedValueOnce([hex('id'), hex('title')].join('\n'));
  query.mockResolvedValueOnce(
    Array.from({ length: 11 }, (_, index) => hex(JSON.stringify({ id: index }))).join('\n')
  );

  const result = await previewEngine(engine('mysql'), {
    offset: 2,
    table: { name: 'items' },
  });
  expect(query).toHaveBeenCalledTimes(2);
  expect(query.mock.calls[1][1]).toContain(
    "JSON_OBJECT('id',CAST(`id` AS CHAR CHARACTER SET utf8mb4),'title',CAST(`title` AS CHAR CHARACTER SET utf8mb4))"
  );
  expect(query.mock.calls[1][1]).toContain('FROM `items` LIMIT 11 OFFSET 2');
  expect(result.rows).toHaveLength(10);
  expect(result.more).toBe(true);
});

it('truncates oversized rows by Unicode code points instead of UTF-16 code units', async () => {
  query.mockResolvedValueOnce(hex('😀'.repeat(1024)));
  const exact = await previewEngine(engine('mongo'), {
    table: { name: 'notes' },
    offset: 0,
  });
  expect(exact.rows).toEqual(['😀'.repeat(1024)]);

  query.mockResolvedValueOnce(hex('😀'.repeat(1025)));
  const truncated = await previewEngine(engine('mongo'), {
    table: { name: 'notes' },
    offset: 0,
  });
  expect(truncated.rows).toEqual(['😀'.repeat(1024) + '…']);
});
