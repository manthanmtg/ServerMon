import { z } from 'zod';

const CRON_FIELD_REGEX = /^[a-zA-Z0-9*/,-]+$/;
const CRON_SINGLE_LINE_FORBIDDEN = /[\r\n\0]/;
const CRON_USER_REGEX = /^[a-zA-Z_][a-zA-Z0-9._-]{0,31}$/;
const CRON_RUN_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export const cronFieldSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(CRON_FIELD_REGEX, 'Cron field contains invalid characters');

export const cronCommandSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (value) => !CRON_SINGLE_LINE_FORBIDDEN.test(value) && value.trim().length > 0,
    'Command must be a single non-empty line'
  );

export const cronCommentSchema = z
  .string()
  .max(500)
  .refine((value) => !CRON_SINGLE_LINE_FORBIDDEN.test(value), 'Comment must be a single line');

export const cronUserSchema = z
  .string()
  .regex(CRON_USER_REGEX, 'User must be a valid system username');

export const CronCreateSchema = z.object({
  minute: cronFieldSchema,
  hour: cronFieldSchema,
  dayOfMonth: cronFieldSchema,
  month: cronFieldSchema,
  dayOfWeek: cronFieldSchema,
  command: cronCommandSchema,
  comment: cronCommentSchema.optional(),
  user: cronUserSchema.optional(),
});

export const CronUpdateSchema = z.object({
  minute: cronFieldSchema.optional(),
  hour: cronFieldSchema.optional(),
  dayOfMonth: cronFieldSchema.optional(),
  month: cronFieldSchema.optional(),
  dayOfWeek: cronFieldSchema.optional(),
  command: cronCommandSchema.optional(),
  comment: cronCommentSchema.optional(),
  enabled: z.boolean().optional(),
});

export function isSafeCronRunId(runId: string): boolean {
  return CRON_RUN_ID_REGEX.test(runId);
}
