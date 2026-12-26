import { describe, expect, it } from 'vitest';
import { CronCreateSchema, CronUpdateSchema, isSafeCronRunId } from './validation';

const validCron = {
  minute: '*/5',
  hour: '0,12',
  dayOfMonth: '*',
  month: 'JAN-MAR',
  dayOfWeek: '1-5',
  command: '/usr/bin/backup --quiet',
  comment: 'Daily backup',
  user: 'backup-user',
};

describe('cron validation', () => {
  it('accepts a complete cron entry', () => {
    expect(CronCreateSchema.parse(validCron)).toEqual(validCron);
  });

  it('requires all schedule fields and a command when creating', () => {
    expect(CronCreateSchema.safeParse({ command: 'true' }).success).toBe(false);
  });

  it('rejects empty, oversized, and invalid schedule fields', () => {
    for (const minute of ['', '1'.repeat(65), '1;2', '1 2']) {
      expect(CronCreateSchema.safeParse({ ...validCron, minute }).success).toBe(false);
    }
  });

  it('rejects blank, oversized, and multiline commands', () => {
    for (const command of ['   ', 'x'.repeat(4097), 'a\nb', 'a\rb', 'a\0b']) {
      expect(CronCreateSchema.safeParse({ ...validCron, command }).success).toBe(false);
    }
  });

  it('checks optional comments and system usernames', () => {
    for (const comment of ['x'.repeat(501), 'line\nbreak', 'null\0byte']) {
      expect(CronCreateSchema.safeParse({ ...validCron, comment }).success).toBe(false);
    }
    for (const user of ['9user', 'bad user', 'x'.repeat(33)]) {
      expect(CronCreateSchema.safeParse({ ...validCron, user }).success).toBe(false);
    }
  });

  it('allows partial updates while validating supplied values', () => {
    expect(CronUpdateSchema.safeParse({ enabled: false }).success).toBe(true);
    expect(CronUpdateSchema.safeParse({ command: '\n' }).success).toBe(false);
    expect(CronUpdateSchema.safeParse({ enabled: 'false' }).success).toBe(false);
  });

  it('accepts schedule fields at the maximum length and rejects longer fields', () => {
    expect(CronCreateSchema.safeParse({ ...validCron, minute: '1'.repeat(64) }).success).toBe(true);
    expect(CronCreateSchema.safeParse({ ...validCron, minute: '1'.repeat(65) }).success).toBe(
      false
    );
  });

  it('validates every supplied schedule field in updates', () => {
    for (const field of ['minute', 'hour', 'dayOfMonth', 'month', 'dayOfWeek']) {
      expect(CronUpdateSchema.safeParse({ [field]: '1;2' }).success).toBe(false);
    }
  });

  it('accepts commands and comments at their maximum lengths', () => {
    expect(
      CronCreateSchema.safeParse({
        ...validCron,
        command: 'x'.repeat(4096),
        comment: 'x'.repeat(500),
      }).success
    ).toBe(true);
  });

  it('accepts valid usernames at their length boundary', () => {
    expect(CronCreateSchema.safeParse({ ...validCron, user: '_' + 'a'.repeat(31) }).success).toBe(
      true
    );
    expect(CronCreateSchema.safeParse({ ...validCron, user: '_' + 'a'.repeat(32) }).success).toBe(
      false
    );
  });

  it('allows omitted optional fields and empty comments', () => {
    const required = {
      minute: '*',
      hour: '*',
      dayOfMonth: '*',
      month: '*',
      dayOfWeek: '*',
      command: 'true',
    };
    expect(CronCreateSchema.safeParse(required).success).toBe(true);
    expect(CronCreateSchema.safeParse({ ...required, comment: '' }).success).toBe(true);
  });

  it('accepts safe run identifiers at the length boundary', () => {
    expect(isSafeCronRunId('run_123-ABC')).toBe(true);
    expect(isSafeCronRunId('a'.repeat(128))).toBe(true);
  });

  it('rejects empty, oversized, and unsafe run identifiers', () => {
    for (const id of ['', 'a'.repeat(129), '../run', 'run id', 'run\n']) {
      expect(isSafeCronRunId(id)).toBe(false);
    }
  });
});
