import { z } from 'zod';

// The browser sends a catalog selection, never SQL, expressions or client flags.
const name = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9_][a-zA-Z0-9_. -]*$/);
export const collection = z.strictObject({ name, namespace: name.optional() });
export const previewRequest = z.strictObject({
  table: collection.optional(),
  offset: z.number().int().min(0).max(10000).default(0),
});
export const previewResponse = z.strictObject({
  database: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/),
  engine: z.enum(['postgres', 'mongo', 'mysql']),
  tables: z.array(collection).max(50),
  rows: z.array(z.string().max(2050)).max(10),
  more: z.boolean(),
});
export type PreviewRequest = z.infer<typeof previewRequest>;
export type PreviewResponse = z.infer<typeof previewResponse>;
