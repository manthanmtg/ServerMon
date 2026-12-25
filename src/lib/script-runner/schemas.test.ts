import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIMEOUT_SECONDS,
  MAX_ENV_VARS,
  MAX_HISTORY_RETENTION_DAYS,
  MAX_HISTORY_RUNS,
  MAX_SCRIPT_ATTACHMENT_BYTES,
  MAX_SCRIPT_ATTACHMENTS,
  SCHEDULE_MAX_MINUTES,
} from '@/modules/script-runner/types';
import {
  defaultsPatchInput,
  directoryInput,
  envGroupInput,
  environmentInput,
  retentionInput,
  runIdInput,
  runRequestInput,
  scheduleInput,
  scriptFolderPatchInput,
  scriptInput,
  scriptPatchInput,
  scriptRetentionInput,
  variableInput,
  variablePatchInput,
} from './schemas';

const VALID_ID = '550E8400-E29B-41D4-A716-446655440000';
const LOWER_ID = VALID_ID.toLowerCase();
const SECOND_ID = '6ba7b810-9dad-41d1-80b4-00c04fd430c8';

describe('script-runner schemas', () => {
  describe('identifiers and directories', () => {
    it('normalizes valid UUIDs to lowercase and rejects invalid IDs', () => {
      expect(runIdInput.parse(VALID_ID)).toBe(LOWER_ID);
      expect(runIdInput.safeParse('not-a-uuid').success).toBe(false);
    });

    it('accepts absolute directories and rejects relative, empty, NUL, or oversized paths', () => {
      expect(directoryInput.parse('/var/lib/servermon-script')).toBe('/var/lib/servermon-script');
      expect(directoryInput.safeParse('relative/path').success).toBe(false);
      expect(directoryInput.safeParse('').success).toBe(false);
      expect(directoryInput.safeParse('/tmp/bad\0path').success).toBe(false);
      expect(directoryInput.safeParse('/' + 'a'.repeat(4096)).success).toBe(false);
    });
  });

  describe('environment variables and groups', () => {
    it('validates variable names, NUL characters, and optional patch values', () => {
      expect(variableInput.parse({ key: 'APP_MODE', value: 'prod', secret: false })).toEqual({
        key: 'APP_MODE',
        value: 'prod',
        secret: false,
      });
      expect(variableInput.safeParse({ key: '1INVALID', value: 'x', secret: false }).success).toBe(
        false
      );
      expect(variableInput.safeParse({ key: 'OK', value: 'a\0b', secret: false }).success).toBe(
        false
      );
      expect(variableInput.safeParse({ key: 'OK', secret: true }).success).toBe(false);
      expect(variablePatchInput.parse({ key: 'OK', secret: true })).toEqual({
        key: 'OK',
        secret: true,
      });
    });

    it('enforces unique keys, variable count, and combined 128 KiB environment limit', () => {
      expect(
        environmentInput.safeParse([
          { key: 'DUP', value: '1' },
          { key: 'DUP', value: '2' },
        ]).success
      ).toBe(false);

      const tooMany = Array.from({ length: MAX_ENV_VARS + 1 }, (_, i) => ({
        key: `VAR_${i}`,
        value: 'x',
      }));
      expect(environmentInput.safeParse(tooMany).success).toBe(false);

      const oversized = Array.from({ length: 32 }, (_, i) => ({
        key: `BIG_${i}`,
        value: 'v'.repeat(4096),
      }));
      expect(environmentInput.safeParse(oversized).success).toBe(false);

      expect(environmentInput.parse([{ key: 'FOO', value: 'bar' }])).toEqual([
        { key: 'FOO', value: 'bar' },
      ]);
    });

    it('validates strict env group payloads with trimmed names and unique member IDs', () => {
      expect(envGroupInput.parse({ name: '  prod  ', variableIds: [VALID_ID] })).toEqual({
        name: 'prod',
        variableIds: [LOWER_ID],
      });
      expect(envGroupInput.safeParse({ name: '   ', variableIds: [LOWER_ID] }).success).toBe(false);
      expect(envGroupInput.safeParse({ name: 'empty', variableIds: [] }).success).toBe(false);
      expect(
        envGroupInput.safeParse({ name: 'dup', variableIds: [VALID_ID, LOWER_ID] }).success
      ).toBe(false);
      expect(
        envGroupInput.safeParse({ name: 'extra', variableIds: [LOWER_ID], note: 'nope' }).success
      ).toBe(false);
    });
  });

  describe('script and launch inputs', () => {
    it('applies defaults and normalizes CRLF line endings for scriptInput', () => {
      const parsed = scriptInput.parse({
        title: '  Backup  ',
        source: 'echo one\r\necho two\r\n',
        cwd: '/tmp',
      });

      expect(parsed).toEqual({
        language: 'bash',
        title: 'Backup',
        source: 'echo one\necho two\n',
        cwd: '/tmp',
        env: [],
        args: [],
        timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
      });
    });

    it('rejects blank or NUL script sources, duplicate link IDs, and invalid folder patches', () => {
      expect(scriptInput.safeParse({ title: 'T', source: '   \n\t', cwd: '/tmp' }).success).toBe(
        false
      );
      expect(scriptInput.safeParse({ title: 'T', source: 'echo \0', cwd: '/tmp' }).success).toBe(
        false
      );
      expect(
        scriptInput.safeParse({
          title: 'T',
          source: 'echo ok',
          cwd: '/tmp',
          envVarIds: [VALID_ID, LOWER_ID],
        }).success
      ).toBe(false);
      expect(
        scriptInput.safeParse({
          title: 'T',
          source: 'echo ok',
          cwd: '/tmp',
          envGroupIds: [LOWER_ID, LOWER_ID],
        }).success
      ).toBe(false);
      expect(scriptFolderPatchInput.parse({ folder: '  ops  ' })).toEqual({ folder: 'ops' });
      expect(scriptFolderPatchInput.safeParse({ folder: 'ops', extra: true }).success).toBe(false);
    });

    it('validates script attachments for filename safety, uniqueness, count, and byte budget', () => {
      const hello = Buffer.from('hello').toString('base64');
      expect(
        scriptInput.parse({
          title: 'With file',
          source: 'cat data.txt',
          cwd: '/tmp',
          attachments: [{ name: 'data.txt', content: hello }],
        }).attachments
      ).toEqual([{ name: 'data.txt', content: hello }]);

      expect(
        scriptInput.safeParse({
          title: 'Bad name',
          source: 'echo hi',
          cwd: '/tmp',
          attachments: [{ name: '../escape.txt', content: hello }],
        }).success
      ).toBe(false);

      expect(
        scriptInput.safeParse({
          title: 'Dup name',
          source: 'echo hi',
          cwd: '/tmp',
          attachments: [
            { name: 'a.txt', content: hello },
            { name: 'a.txt', content: hello },
          ],
        }).success
      ).toBe(false);

      expect(
        scriptInput.safeParse({
          title: 'Invalid chars',
          source: 'echo hi',
          cwd: '/tmp',
          attachments: [{ name: 'a.txt', content: 'ab-c' }],
        }).success
      ).toBe(false);

      const tooMany = Array.from({ length: MAX_SCRIPT_ATTACHMENTS + 1 }, (_, i) => ({
        name: `f${i}.txt`,
        content: hello,
      }));
      expect(
        scriptInput.safeParse({
          title: 'Too many',
          source: 'echo hi',
          cwd: '/tmp',
          attachments: tooMany,
        }).success
      ).toBe(false);

      const overBudget = Buffer.alloc(MAX_SCRIPT_ATTACHMENT_BYTES + 1, 1).toString('base64');
      expect(
        scriptInput.safeParse({
          title: 'Too big',
          source: 'echo hi',
          cwd: '/tmp',
          attachments: [{ name: 'big.bin', content: overBudget }],
        }).success
      ).toBe(false);
    });

    it('accepts optional language/env on scriptPatchInput and nullable pythonEnvironmentId', () => {
      const parsed = scriptPatchInput.parse({
        title: 'Py job',
        source: 'print(1)',
        cwd: '/tmp',
        pythonEnvironmentId: null,
      });
      expect(parsed.language).toBeUndefined();
      expect(parsed.env).toBeUndefined();
      expect(parsed.pythonEnvironmentId).toBeNull();
    });

    it('parses runRequestInput union variants and rejects malformed combinations', () => {
      expect(runRequestInput.parse({ scriptId: VALID_ID })).toEqual({ scriptId: LOWER_ID });
      expect(runRequestInput.parse({ id: VALID_ID, rerunOf: SECOND_ID })).toEqual({
        id: LOWER_ID,
        rerunOf: SECOND_ID,
      });
      expect(
        runRequestInput.parse({
          title: 'Ad hoc',
          source: 'echo hi',
          cwd: '/tmp',
          language: 'node',
        })
      ).toMatchObject({
        title: 'Ad hoc',
        source: 'echo hi',
        cwd: '/tmp',
        language: 'node',
      });
      expect(runRequestInput.safeParse({ scriptId: LOWER_ID, unknownField: 1 }).success).toBe(
        false
      );
      expect(runRequestInput.safeParse({ title: 'Missing source' }).success).toBe(false);
    });
  });

  describe('schedules and retention settings', () => {
    it('enforces 5-minute steps and bounds for interval schedules', () => {
      expect(scheduleInput.parse({ intervalMinutes: 15, enabled: true })).toEqual({
        intervalMinutes: 15,
        enabled: true,
      });
      expect(scheduleInput.safeParse({ intervalMinutes: 7, enabled: true }).success).toBe(false);
      expect(scheduleInput.safeParse({ intervalMinutes: 0, enabled: true }).success).toBe(false);
      expect(
        scheduleInput.safeParse({ intervalMinutes: SCHEDULE_MAX_MINUTES + 5, enabled: true })
          .success
      ).toBe(false);
      expect(
        scheduleInput.safeParse({ intervalMinutes: 15, enabled: true, extra: true }).success
      ).toBe(false);
    });

    it('validates calendar schedule frequency, HH:MM time, and named timezone', () => {
      expect(
        scheduleInput.parse({
          enabled: true,
          calendar: { frequency: 'weekdays', time: '08:30', timeZone: ' UTC ' },
        })
      ).toEqual({
        enabled: true,
        calendar: { frequency: 'weekdays', time: '08:30', timeZone: 'UTC' },
      });
      expect(
        scheduleInput.safeParse({
          enabled: true,
          calendar: { frequency: 'monthly', time: '08:30', timeZone: 'UTC' },
        }).success
      ).toBe(false);
      expect(
        scheduleInput.safeParse({
          enabled: true,
          calendar: { frequency: 'daily', time: '25:00', timeZone: 'UTC' },
        }).success
      ).toBe(false);
      expect(
        scheduleInput.safeParse({
          enabled: true,
          calendar: { frequency: 'daily', time: '08:30', timeZone: 'Mars/Olympus' },
        }).success
      ).toBe(false);
    });

    it('validates retention bounds and requires at least one field in defaultsPatchInput', () => {
      expect(retentionInput.parse({ logRetentionDays: 30 })).toEqual({ logRetentionDays: 30 });
      expect(retentionInput.safeParse({ logRetentionDays: 0 }).success).toBe(false);
      expect(retentionInput.safeParse({ logRetentionDays: 366 }).success).toBe(false);

      expect(
        scriptRetentionInput.parse({
          historyRetentionDays: MAX_HISTORY_RETENTION_DAYS,
          maxHistoryRuns: MAX_HISTORY_RUNS,
        })
      ).toEqual({
        historyRetentionDays: MAX_HISTORY_RETENTION_DAYS,
        maxHistoryRuns: MAX_HISTORY_RUNS,
      });
      expect(scriptRetentionInput.safeParse({ maxHistoryRuns: MAX_HISTORY_RUNS + 1 }).success).toBe(
        false
      );
      expect(scriptRetentionInput.safeParse({ unknown: 1 }).success).toBe(false);

      expect(defaultsPatchInput.safeParse({}).success).toBe(false);
      expect(defaultsPatchInput.parse({ maxConcurrentRuns: 4 })).toEqual({ maxConcurrentRuns: 4 });
      expect(defaultsPatchInput.safeParse({ maxConcurrentRuns: 9 }).success).toBe(false);
    });
  });
});
