import type { z } from 'zod';
import { CliError } from './contract';

export function invalidCursor() {
  return new CliError('INVALID_INPUT', 'The cursor is invalid for this resource or filter.', [
    'cursor',
  ]);
}

export function readCursor<T extends z.ZodType>(cursor: string, schema: T): z.output<T> {
  try {
    const bytes = Buffer.from(cursor, 'base64url');
    if (bytes.toString('base64url') === cursor) {
      const result = schema.safeParse(JSON.parse(bytes.toString('utf8')));
      if (result.success) return result.data;
    }
  } catch {
    // All invalid cursor encodings share one public error.
  }
  throw invalidCursor();
}

export function page<Row, Data>(
  rows: Row[],
  limit: number,
  project: (row: Row) => Data,
  cursor: (row: Row) => object
) {
  const data = rows.slice(0, limit);
  return {
    data: data.map(project),
    nextCursor:
      rows.length > limit
        ? Buffer.from(JSON.stringify(cursor(data[data.length - 1]))).toString('base64url')
        : null,
  };
}
