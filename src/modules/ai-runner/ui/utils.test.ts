/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import {
  describeWeekdays,
  emptyScheduleForm,
  formatCountdown,
  formatDayOfWeekField,
  formatDuration,
  getDefaultCronExpressionForMode,
  formatRunsPerDayLabel,
  deriveScheduleDashboardState,
  deriveRunnerInventoryCounts,
  getRunStatusVariant,
  getScheduleStatusVariant,
  humanizeCron,
  summarizeRunsPerDay,
  parseScheduleBuilder,
  profileCopyIdentity,
  mergeLogEntries,
} from './utils';
import type { AIRunnerLogEntry } from '../types';

function createLogEntry(
  entry: Pick<AIRunnerLogEntry, 'id' | 'timestamp' | 'level' | 'message'>
): AIRunnerLogEntry {
  return {
    component: 'ai-runner',
    event: 'runner.log',
    sessionId: 'session-1',
    pid: 1234,
    ...entry,
  };
}

describe('ai-runner ui utils', () => {
  it('keeps profile copy suffixes within both limits and skips conflicting names and slugs', () => {
    const source = { name: 'A'.repeat(120), slug: 'a'.repeat(120) };
    const copy = profileCopyIdentity(source, [
      source,
      { name: 'A'.repeat(115) + ' Copy', slug: 'other' },
      { name: 'Another', slug: 'a'.repeat(113) + '-copy-2' },
    ]);
    expect(copy).toEqual({ name: 'A'.repeat(113) + ' Copy 3', slug: 'a'.repeat(113) + '-copy-3' });
  });

  describe('emptyScheduleForm', () => {
    it('prefers explicit values over defaults', () => {
      expect(emptyScheduleForm('profile-1', '/tmp/work')).toMatchObject({
        agentProfileId: 'profile-1',
        workingDirectory: '/tmp/work',
        timeout: 30,
        retries: 1,
        cronExpression: '0 9 * * 1-5',
        enabled: true,
      });
    });

    it('falls back to the public default workdir when no directory is provided', () => {
      const previous = process.env.NEXT_PUBLIC_DEFAULT_WORKDIR;
      process.env.NEXT_PUBLIC_DEFAULT_WORKDIR = '/srv/default';

      try {
        expect(emptyScheduleForm().workingDirectory).toBe('/srv/default');
      } finally {
        process.env.NEXT_PUBLIC_DEFAULT_WORKDIR = previous;
      }
    });
  });

  describe('formatDuration', () => {
    it('formats empty, second, minute, and hour durations', () => {
      expect(formatDuration()).toBe('—');
      expect(formatDuration(45)).toBe('45s');
      expect(formatDuration(125)).toBe('2m 5s');
      expect(formatDuration(3665)).toBe('1h 1m');
    });
  });

  describe('formatCountdown', () => {
    const now = new Date('2026-04-22T11:38:00.000Z').getTime();

    it('handles missing, due, future, and overdue targets', () => {
      expect(formatCountdown(undefined, now)).toBe('Waiting for enablement');
      expect(formatCountdown('2026-04-22T11:38:00.000Z', now)).toBe('due now');
      expect(formatCountdown('2026-04-22T11:39:05.000Z', now)).toBe('in 1m 5s');
      expect(formatCountdown('2026-04-21T10:36:56.000Z', now)).toBe('overdue by 1d 1h 1m 4s');
    });
  });

  describe('weekday helpers', () => {
    it('compresses weekday selections into cron ranges', () => {
      expect(formatDayOfWeekField([])).toBe('*');
      expect(formatDayOfWeekField([1, 2, 3, 4, 5])).toBe('1-5');
      expect(formatDayOfWeekField([6, 0, 2, 2])).toBe('0,2,6');
    });

    it('describes common weekday groups and custom selections', () => {
      expect(describeWeekdays([])).toBe('Every day');
      expect(describeWeekdays([1, 2, 3, 4, 5])).toBe('Weekdays');
      expect(describeWeekdays([0, 6])).toBe('Weekends');
      expect(describeWeekdays([5, 1, 3])).toBe('Mon, Wed, Fri');
    });
  });

  describe('parseScheduleBuilder', () => {
    it('parses interval, hourly, daily, weekly, and monthly expressions', () => {
      expect(parseScheduleBuilder('*/15 * * * *')).toEqual({ mode: 'every', interval: 15 });
      expect(parseScheduleBuilder('5 * * * *')).toEqual({ mode: 'hourly', minute: 5 });
      expect(parseScheduleBuilder('30 9 * * *')).toEqual({ mode: 'daily', hour: 9, minute: 30 });
      expect(parseScheduleBuilder('45 6 * * 1-5')).toEqual({
        mode: 'weekly',
        hour: 6,
        minute: 45,
        days: [1, 2, 3, 4, 5],
      });
      expect(parseScheduleBuilder('0 8 1 * *')).toEqual({
        mode: 'monthly',
        dayOfMonth: 1,
        hour: 8,
        minute: 0,
      });
    });

    it('treats invalid or unsupported cron expressions as advanced', () => {
      expect(parseScheduleBuilder('*/0 * * * *')).toEqual({ mode: 'advanced' });
      expect(parseScheduleBuilder('0 9 * * 5-1')).toEqual({ mode: 'advanced' });
      expect(parseScheduleBuilder('0 9 * * * extra')).toEqual({ mode: 'advanced' });
    });
  });

  describe('humanizeCron', () => {
    it('adds a cronstrue description for custom cron expressions', () => {
      expect(humanizeCron('30 1-23/2 * * *')).toBe(
        'Custom cron: 30 1-23/2 * * * (At 30 minutes past the hour, every 2 hours, between 01:00 AM and 11:59 PM)'
      );
    });
  });

  describe('runs per day estimates', () => {
    it('sums exact enabled daily schedules', () => {
      const summary = summarizeRunsPerDay([
        { cronExpression: '0 9 * * *', enabled: true },
        { cronExpression: '30 17 * * *', enabled: true },
        { cronExpression: '0 22 * * *', enabled: false },
      ]);

      expect(summary).toEqual({ runsPerDay: 2, approximate: false });
      expect(formatRunsPerDayLabel(summary)).toBe('2 runs/day');
    });

    it('marks weekday, monthly, and advanced cron totals as approximate', () => {
      const summary = summarizeRunsPerDay([
        { cronExpression: '0 9 * * 1-5', enabled: true },
        { cronExpression: '0 8 1 * *', enabled: true },
        { cronExpression: '30 1-23/2 * * *', enabled: true },
      ]);

      expect(summary?.approximate).toBe(true);
      expect(formatRunsPerDayLabel(summary)).toBe('≈12.7 runs/day');
    });
  });

  describe('deriveScheduleDashboardState', () => {
    it('summarizes and orders schedules without mutating the source list', () => {
      const now = new Date('2026-04-29T12:00:00.000Z').getTime();
      const schedules = [
        {
          _id: 'disabled',
          name: 'Disabled',
          agentProfileId: 'profile-2',
          enabled: false,
          updatedAt: '2026-04-29T11:00:00.000Z',
        },
        {
          _id: 'later',
          name: 'Later',
          agentProfileId: 'profile-1',
          enabled: true,
          nextRunTime: '2026-04-29T15:00:00.000Z',
          lastRunAt: '2026-04-28T11:30:00.000Z',
          updatedAt: '2026-04-29T10:00:00.000Z',
        },
        {
          _id: 'soon',
          name: 'Soon',
          agentProfileId: 'profile-1',
          enabled: true,
          nextRunTime: '2026-04-29T13:00:00.000Z',
          lastRunAt: '2026-04-29T11:30:00.000Z',
          updatedAt: '2026-04-29T09:00:00.000Z',
        },
      ];

      const state = deriveScheduleDashboardState(schedules, now);

      expect(state.enabledScheduleCount).toBe(2);
      expect(state.pausedScheduleCount).toBe(1);
      expect(state.scheduledProfileCount).toBe(2);
      expect(state.recentlyActiveScheduleCount).toBe(1);
      expect(state.nextSchedule?._id).toBe('soon');
      expect(state.sortedSchedules.map((schedule) => schedule._id)).toEqual([
        'soon',
        'later',
        'disabled',
      ]);
      expect(schedules.map((schedule) => schedule._id)).toEqual(['disabled', 'later', 'soon']);
    });
  });

  describe('deriveRunnerInventoryCounts', () => {
    it('summarizes enabled profiles and workspace state in one pass', () => {
      const state = deriveRunnerInventoryCounts({
        profiles: [{ enabled: true }, { enabled: false }, { enabled: true }],
        workspaces: [
          { enabled: true, blocking: false },
          { enabled: false, blocking: true },
          { enabled: true, blocking: true },
        ],
      });

      expect(state.enabledProfileCount).toBe(2);
      expect(state.activeWorkspaceCount).toBe(2);
      expect(state.blockingWorkspaceCount).toBe(2);
    });
  });

  describe('mergeLogEntries', () => {
    it('deduplicates, orders, caps entries, and parses each timestamp once', () => {
      const parseSpy = vi.spyOn(Date, 'parse');
      const current: AIRunnerLogEntry[] = [
        createLogEntry({
          id: 'current',
          timestamp: '2026-04-29T12:00:02.000Z',
          level: 'info',
          message: 'Current',
        }),
        createLogEntry({
          id: 'replace',
          timestamp: '2026-04-29T12:00:01.000Z',
          level: 'warn',
          message: 'Old',
        }),
      ];
      const incoming: AIRunnerLogEntry[] = [
        createLogEntry({
          id: 'replace',
          timestamp: '2026-04-29T12:00:03.000Z',
          level: 'error',
          message: 'New',
        }),
        createLogEntry({
          id: 'incoming',
          timestamp: '2026-04-29T12:00:00.000Z',
          level: 'debug',
          message: 'Incoming',
        }),
      ];

      expect(mergeLogEntries(current, incoming, 2).map((entry) => entry.id)).toEqual([
        'current',
        'replace',
      ]);
      expect(parseSpy).toHaveBeenCalledTimes(3);
      parseSpy.mockRestore();
    });
  });

  describe('status helpers', () => {
    it('maps schedule statuses to badge variants', () => {
      expect(getScheduleStatusVariant('completed')).toBe('success');
      expect(getScheduleStatusVariant('running')).toBe('warning');
      expect(getScheduleStatusVariant('failed')).toBe('destructive');
      expect(getScheduleStatusVariant(undefined)).toBe('outline');
    });

    it('maps run statuses to badge variants', () => {
      expect(getRunStatusVariant('completed')).toBe('success');
      expect(getRunStatusVariant('running')).toBe('default');
      expect(getRunStatusVariant('queued')).toBe('warning');
      expect(getRunStatusVariant('timeout')).toBe('destructive');
      expect(getRunStatusVariant(undefined)).toBe('outline');
    });
  });

  describe('getDefaultCronExpressionForMode', () => {
    it('returns mode-specific defaults and omits advanced mode', () => {
      expect(getDefaultCronExpressionForMode('every')).toBe('*/15 * * * *');
      expect(getDefaultCronExpressionForMode('hourly')).toBe('0 * * * *');
      expect(getDefaultCronExpressionForMode('daily')).toBe('0 9 * * *');
      expect(getDefaultCronExpressionForMode('weekly')).toBe('0 9 * * 1-5');
      expect(getDefaultCronExpressionForMode('monthly')).toBe('0 9 1 * *');
      expect(getDefaultCronExpressionForMode('advanced')).toBeNull();
    });
  });
});
