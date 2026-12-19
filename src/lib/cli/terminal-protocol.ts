import { z } from 'zod';
import { nodeSlug } from './contract';

export const terminalNamespace = '/cli/terminal';
export const terminalSize = z.strictObject({
  cols: z.number().int().min(10).max(500),
  rows: z.number().int().min(5).max(200),
});
export const terminalTarget = z.strictObject({ node: nodeSlug.optional() });
export const terminalTicket = z.strictObject({
  ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
