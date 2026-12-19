import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { page, readCursor } from './pagination';

const schema = z.object({ id: z.number() });
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('readCursor', () => {
  it('decodes a valid cursor using the resource schema', () => {
    expect(readCursor(encode({ id: 42 }), schema)).toEqual({ id: 42 });
  });

  it.each([
    ['noncanonical encoding', 'e30='],
    ['invalid base64url', '%%%'],
    ['invalid JSON', Buffer.from('{').toString('base64url')],
    ['wrong shape', encode({ id: '42' })],
  ])('rejects %s with the same public error', (_description, cursor) => {
    expect(() => readCursor(cursor, schema)).toThrow(
      'The cursor is invalid for this resource or filter.'
    );
  });
});

describe('page', () => {
  const project = (row: { id: number }) => row.id;
  const cursor = (row: { id: number }) => ({ id: row.id });

  it('returns an empty page without a cursor', () => {
    expect(page([], 2, project, cursor)).toEqual({ data: [], nextCursor: null });
  });

  it('omits a cursor when the rows fit exactly', () => {
    expect(page([{ id: 1 }, { id: 2 }], 2, project, cursor)).toEqual({
      data: [1, 2],
      nextCursor: null,
    });
  });

  it('projects only the page and creates a cursor from its last row', () => {
    const result = page([{ id: 1 }, { id: 2 }, { id: 3 }], 2, project, cursor);
    expect(result.data).toEqual([1, 2]);
    expect(result.nextCursor).not.toBeNull();
    expect(readCursor(result.nextCursor!, schema)).toEqual({ id: 2 });
  });
});
