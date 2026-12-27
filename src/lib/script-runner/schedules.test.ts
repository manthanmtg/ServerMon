// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const mocks = vi.hoisted(() => ({
  randomUUID: vi.fn(() => 'run-uuid-1'),
  warn: vi.fn(),
  runExists: vi.fn(),
  scriptFind: vi.fn(),
  findRun: vi.fn(),
  findScript: vi.fn(),
  nextCalendarRun: vi.fn(),
  enqueueRun: vi.fn(),
}));

vi.mock('node:crypto', () => ({
  randomUUID: mocks.randomUUID,
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    warn: mocks.warn,
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

vi.mock('@/models/ScriptRunner', () => ({
  ScriptRunnerRun: {
    exists: mocks.runExists,
  },
  ScriptRunnerScript: {
    find: mocks.scriptFind,
  },
}));

vi.mock('./calendar', () => ({
  nextCalendarRun: mocks.nextCalendarRun,
}));

vi.mock('./environment', () => ({
  EnvironmentKeyError: class EnvironmentKeyError extends Error {
    constructor() {
      super(
        'Configure JWT_SECRET on the web service and script worker to use environment variables.'
      );
    }
  },
}));

vi.mock('./queue', () => ({
  enqueueRun: mocks.enqueueRun,
  RunQueueError: class RunQueueError extends Error {
    constructor(
      message: string,
      public readonly status: number
    ) {
      super(message);
    }
  },
}));

vi.mock('./store', () => ({
  ACTIVE_STATUSES: ['queued', 'queued_linked', 'queued_python', 'queued_attachments', 'running'],
  runnerHost: 'host-a',
  findRun: mocks.findRun,
  findScript: mocks.findScript,
}));

vi.mock('./variables', () => ({
  LinkedVariableError: class LinkedVariableError extends Error {
    constructor(
      message: string,
      public readonly status: number
    ) {
      super(message);
    }
  },
}));

import { EnvironmentKeyError } from './environment';
import { RunQueueError } from './queue';
import { applyScriptSchedule, enqueueDueSchedules, scheduleResponse } from './schedules';
import { LinkedVariableError } from './variables';

const CALENDAR = {
  frequency: 'daily' as const,
  time: '09:30',
  timeZone: 'UTC',
};

function chainLean<T>(value: T) {
  const chain = {
    sort: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    select: vi.fn(() => chain),
    lean: vi.fn(async () => value),
  };
  return chain;
}

describe('scheduleResponse', () => {
  it('formats an interval schedule with ISO timestamps and metadata', () => {
    const nextRunAt = new Date('2026-12-28T00:00:00.000Z');
    const lastAttemptAt = new Date('2026-12-27T23:45:00.000Z');

    expect(
      scheduleResponse('script-1', {
        intervalMinutes: 15,
        enabled: true,
        requestedBy: 'admin',
        nextRunAt,
        lastAttemptAt,
        lastOutcome: 'queued',
        lastError: undefined,
      })
    ).toEqual({
      scriptId: 'script-1',
      intervalMinutes: 15,
      enabled: true,
      nextRunAt: '2026-12-28T00:00:00.000Z',
      lastAttemptAt: '2026-12-27T23:45:00.000Z',
      lastOutcome: 'queued',
      lastError: undefined,
    });
  });

  it('formats a calendar schedule and omits undefined timestamps', () => {
    expect(
      scheduleResponse('script-2', {
        calendar: CALENDAR,
        enabled: false,
        requestedBy: 'admin',
        lastOutcome: 'failed',
        lastError: 'Worker offline',
      })
    ).toEqual({
      scriptId: 'script-2',
      calendar: CALENDAR,
      enabled: false,
      nextRunAt: undefined,
      lastAttemptAt: undefined,
      lastOutcome: 'failed',
      lastError: 'Worker offline',
    });
  });

  it('throws when schedule has neither calendar nor interval timing', () => {
    expect(() =>
      scheduleResponse('script-3', {
        enabled: true,
        requestedBy: 'admin',
      })
    ).toThrow('Script schedule has no timing configuration.');
  });
});

describe('applyScriptSchedule', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T23:40:00.000Z'));
  });

  it('enables an interval schedule and unsets stale calendar and pending fields', async () => {
    const nextRunAt = new Date('2026-12-27T23:55:00.000Z');
    const findOneAndUpdate = vi.fn(() =>
      chainLean({
        schedule: {
          intervalMinutes: 15,
          enabled: true,
          requestedBy: 'alice',
          nextRunAt,
        },
      })
    );
    mocks.findScript.mockReturnValue({ findOneAndUpdate });

    const result = await applyScriptSchedule('script-1', { intervalMinutes: 15 }, true, 'alice');

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        $or: [
          {
            $nor: [
              {
                'schedule.intervalMinutes': 15,
                'schedule.calendar': { $exists: false },
              },
            ],
          },
          { 'schedule.enabled': { $ne: true } },
        ],
      },
      {
        $set: {
          'schedule.intervalMinutes': 15,
          'schedule.enabled': true,
          'schedule.requestedBy': 'alice',
          'schedule.nextRunAt': nextRunAt,
        },
        $unset: {
          'schedule.pendingRunId': 1,
          'schedule.pendingScheduledFor': 1,
          'schedule.lastAttemptAt': 1,
          'schedule.lastOutcome': 1,
          'schedule.lastError': 1,
          'schedule.calendar': 1,
        },
      },
      { returnDocument: 'after', timestamps: false }
    );
    expect(result).toEqual({
      scriptId: 'script-1',
      intervalMinutes: 15,
      enabled: true,
      nextRunAt: '2026-12-27T23:55:00.000Z',
      lastAttemptAt: undefined,
      lastOutcome: undefined,
      lastError: undefined,
    });
  });

  it('enables a calendar schedule using nextCalendarRun and unsets intervalMinutes', async () => {
    const nextCalendarDate = new Date('2026-12-28T09:30:00.000Z');
    mocks.nextCalendarRun.mockReturnValue(nextCalendarDate);
    const findOneAndUpdate = vi.fn(() =>
      chainLean({
        schedule: {
          calendar: CALENDAR,
          enabled: true,
          requestedBy: 'bob',
          nextRunAt: nextCalendarDate,
        },
      })
    );
    mocks.findScript.mockReturnValue({ findOneAndUpdate });

    const result = await applyScriptSchedule('script-2', { calendar: CALENDAR }, true, 'bob');

    expect(mocks.nextCalendarRun).toHaveBeenCalledWith(
      CALENDAR,
      new Date('2026-12-27T23:40:00.000Z')
    );
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        $or: [
          {
            $nor: [
              {
                'schedule.calendar.frequency': 'daily',
                'schedule.calendar.time': '09:30',
                'schedule.calendar.timeZone': 'UTC',
              },
            ],
          },
          { 'schedule.enabled': { $ne: true } },
        ],
      },
      {
        $set: {
          'schedule.calendar': CALENDAR,
          'schedule.enabled': true,
          'schedule.requestedBy': 'bob',
          'schedule.nextRunAt': nextCalendarDate,
        },
        $unset: {
          'schedule.pendingRunId': 1,
          'schedule.pendingScheduledFor': 1,
          'schedule.lastAttemptAt': 1,
          'schedule.lastOutcome': 1,
          'schedule.lastError': 1,
          'schedule.intervalMinutes': 1,
        },
      },
      { returnDocument: 'after', timestamps: false }
    );
    expect(result?.nextRunAt).toBe('2026-12-28T09:30:00.000Z');
  });

  it('disables a schedule and unsets nextRunAt', async () => {
    const findOneAndUpdate = vi.fn(() =>
      chainLean({
        schedule: {
          intervalMinutes: 30,
          enabled: false,
          requestedBy: 'alice',
        },
      })
    );
    mocks.findScript.mockReturnValue({ findOneAndUpdate });

    const result = await applyScriptSchedule('script-3', { intervalMinutes: 30 }, false, 'alice');

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.any(Object),
      {
        $set: {
          'schedule.intervalMinutes': 30,
          'schedule.enabled': false,
          'schedule.requestedBy': 'alice',
        },
        $unset: {
          'schedule.pendingRunId': 1,
          'schedule.pendingScheduledFor': 1,
          'schedule.lastAttemptAt': 1,
          'schedule.lastOutcome': 1,
          'schedule.lastError': 1,
          'schedule.calendar': 1,
          'schedule.nextRunAt': 1,
        },
      },
      { returnDocument: 'after', timestamps: false }
    );
    expect(result?.enabled).toBe(false);
    expect(result?.nextRunAt).toBeUndefined();
  });

  it('returns the existing schedule when update filter matches nothing', async () => {
    const existing = {
      intervalMinutes: 10,
      enabled: true,
      requestedBy: 'alice',
      nextRunAt: new Date('2026-12-27T23:50:00.000Z'),
    };
    const findOneAndUpdate = vi.fn(() => chainLean(null));
    const select = vi.fn(() => ({ lean: vi.fn(async () => ({ schedule: existing })) }));
    mocks.findScript.mockReturnValue({ findOneAndUpdate, select });

    const result = await applyScriptSchedule('script-4', { intervalMinutes: 10 }, true, 'bob');

    expect(select).toHaveBeenCalledWith('schedule');
    expect(result).toEqual({
      scriptId: 'script-4',
      intervalMinutes: 10,
      enabled: true,
      nextRunAt: '2026-12-27T23:50:00.000Z',
      lastAttemptAt: undefined,
      lastOutcome: undefined,
      lastError: undefined,
    });
  });

  it('returns null when the script does not exist', async () => {
    mocks.findScript.mockReturnValue({
      findOneAndUpdate: vi.fn(() => chainLean(null)),
      select: vi.fn(() => ({ lean: vi.fn(async () => null) })),
    });

    await expect(
      applyScriptSchedule('missing', { intervalMinutes: 10 }, true, 'alice')
    ).resolves.toBeNull();
  });
});

describe('enqueueDueSchedules', () => {
  const now = new Date('2026-12-27T23:40:00.000Z');
  const dueAt = new Date('2026-12-27T23:15:00.000Z');

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    mocks.runExists.mockResolvedValue(null);
    mocks.enqueueRun.mockResolvedValue(undefined);
  });

  it('resumes a pending schedule, enqueues the run, and marks it queued', async () => {
    const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    mocks.scriptFind
      .mockReturnValueOnce(
        chainLean([
          {
            _id: 'script-1',
            schedule: {
              intervalMinutes: 10,
              enabled: true,
              requestedBy: 'alice',
              pendingRunId: 'pending-1',
              pendingScheduledFor: dueAt,
              nextRunAt: new Date('2026-12-27T23:50:00.000Z'),
            },
          },
        ])
      )
      .mockReturnValueOnce(chainLean([]));
    mocks.findRun.mockReturnValue(chainLean(null));
    mocks.findScript.mockReturnValue({
      findOne: vi.fn(() => chainLean({ _id: 'script-1' })),
      updateOne,
    });

    await enqueueDueSchedules(now, new AbortController().signal);

    expect(mocks.enqueueRun).toHaveBeenCalledWith(
      { id: 'pending-1', scriptId: 'script-1' },
      'alice',
      dueAt
    );
    expect(updateOne).toHaveBeenCalledWith(
      { 'schedule.pendingRunId': 'pending-1' },
      {
        $set: { 'schedule.lastOutcome': 'queued' },
        $unset: { 'schedule.pendingRunId': 1, 'schedule.pendingScheduledFor': 1 },
      },
      { timestamps: false }
    );
  });

  it('skips enqueueRun when the pending run ID already exists', async () => {
    const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    mocks.scriptFind
      .mockReturnValueOnce(
        chainLean([
          {
            _id: 'script-1',
            schedule: {
              intervalMinutes: 10,
              enabled: true,
              requestedBy: 'alice',
              pendingRunId: 'pending-exists',
              pendingScheduledFor: dueAt,
            },
          },
        ])
      )
      .mockReturnValueOnce(chainLean([]));
    mocks.findRun.mockReturnValue(chainLean({ _id: 'pending-exists' }));
    mocks.findScript.mockReturnValue({ updateOne });

    await enqueueDueSchedules(now, new AbortController().signal);

    expect(mocks.enqueueRun).not.toHaveBeenCalled();
    expect(updateOne).toHaveBeenCalledWith(
      { 'schedule.pendingRunId': 'pending-exists' },
      {
        $set: { 'schedule.lastOutcome': 'queued' },
        $unset: { 'schedule.pendingRunId': 1, 'schedule.pendingScheduledFor': 1 },
      },
      { timestamps: false }
    );
  });

  it('marks the dispatch skipped when a previous scheduled run is still active', async () => {
    const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    mocks.scriptFind
      .mockReturnValueOnce(
        chainLean([
          {
            _id: 'script-1',
            schedule: {
              intervalMinutes: 10,
              enabled: true,
              requestedBy: 'alice',
              pendingRunId: 'pending-skip',
              pendingScheduledFor: dueAt,
            },
          },
        ])
      )
      .mockReturnValueOnce(chainLean([]));
    mocks.findRun.mockReturnValue(chainLean(null));
    mocks.runExists.mockResolvedValue({ _id: 'active-run' });
    mocks.findScript.mockReturnValue({ updateOne });

    await enqueueDueSchedules(now, new AbortController().signal);

    expect(mocks.enqueueRun).not.toHaveBeenCalled();
    expect(mocks.runExists).toHaveBeenCalledWith({
      host: 'host-a',
      scriptId: 'script-1',
      status: {
        $in: ['queued', 'queued_linked', 'queued_python', 'queued_attachments', 'running'],
      },
      scheduledFor: { $exists: true },
    });
    expect(updateOne).toHaveBeenCalledWith(
      { 'schedule.pendingRunId': 'pending-skip' },
      {
        $set: {
          'schedule.lastOutcome': 'skipped',
          'schedule.lastError': 'The previous scheduled run is still active.',
        },
        $unset: { 'schedule.pendingRunId': 1, 'schedule.pendingScheduledFor': 1 },
      },
      { timestamps: false }
    );
  });

  it('exits dispatch quietly when pendingRunId is missing or cleared before enqueue', async () => {
    const updateOne = vi.fn();
    mocks.scriptFind
      .mockReturnValueOnce(
        chainLean([
          {
            _id: 'script-missing',
            schedule: { intervalMinutes: 10, enabled: true, requestedBy: 'alice' },
          },
          {
            _id: 'script-cleared',
            schedule: {
              intervalMinutes: 10,
              enabled: true,
              requestedBy: 'alice',
              pendingRunId: 'cleared-1',
              pendingScheduledFor: dueAt,
            },
          },
        ])
      )
      .mockReturnValueOnce(chainLean([]));
    mocks.findRun.mockReturnValue(chainLean(null));
    mocks.findScript.mockReturnValue({
      findOne: vi.fn(() => chainLean(null)),
      updateOne,
    });

    await enqueueDueSchedules(now, new AbortController().signal);

    expect(mocks.enqueueRun).not.toHaveBeenCalled();
    expect(updateOne).not.toHaveBeenCalled();
  });

  it.each([
    ['RunQueueError', new RunQueueError('Worker is offline.', 503), 'Worker is offline.'],
    [
      'LinkedVariableError',
      new LinkedVariableError('A linked environment variable is unavailable.', 422),
      'A linked environment variable is unavailable.',
    ],
    [
      'EnvironmentKeyError',
      new EnvironmentKeyError(),
      'Configure JWT_SECRET on the web service and script worker to use environment variables.',
    ],
    ['ZodError', new z.ZodError([]), 'The saved launch configuration is invalid.'],
  ])('records failed outcome with message for %s', async (_label, error, expectedMessage) => {
    const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    mocks.scriptFind
      .mockReturnValueOnce(
        chainLean([
          {
            _id: 'script-err',
            schedule: {
              intervalMinutes: 10,
              enabled: true,
              requestedBy: 'alice',
              pendingRunId: 'pending-err',
              pendingScheduledFor: dueAt,
            },
          },
        ])
      )
      .mockReturnValueOnce(chainLean([]));
    mocks.findRun.mockReturnValue(chainLean(null));
    mocks.findScript.mockReturnValue({
      findOne: vi.fn(() => chainLean({ _id: 'script-err' })),
      updateOne,
    });
    mocks.enqueueRun.mockRejectedValueOnce(error);

    await enqueueDueSchedules(now, new AbortController().signal);

    expect(updateOne).toHaveBeenCalledWith(
      { 'schedule.pendingRunId': 'pending-err' },
      {
        $set: {
          'schedule.lastOutcome': 'failed',
          'schedule.lastError': expectedMessage,
        },
        $unset: { 'schedule.pendingRunId': 1, 'schedule.pendingScheduledFor': 1 },
      },
      { timestamps: false }
    );
  });

  it('keeps pending state to retry unexpected errors while nextRunAt is in the future', async () => {
    const updateOne = vi.fn();
    mocks.scriptFind
      .mockReturnValueOnce(
        chainLean([
          {
            _id: 'script-retry',
            schedule: {
              intervalMinutes: 10,
              enabled: true,
              requestedBy: 'alice',
              pendingRunId: 'pending-retry',
              pendingScheduledFor: dueAt,
              nextRunAt: new Date(now.getTime() + 60_000),
            },
          },
        ])
      )
      .mockReturnValueOnce(chainLean([]));
    mocks.findRun.mockReturnValue(chainLean(null));
    mocks.findScript.mockReturnValue({
      findOne: vi.fn(() => chainLean({ _id: 'script-retry' })),
      updateOne,
    });
    mocks.enqueueRun.mockRejectedValueOnce(new TypeError('transient socket drop'));

    await enqueueDueSchedules(now, new AbortController().signal);

    expect(mocks.warn).toHaveBeenCalledWith('Could not dispatch a scheduled script', {
      scriptId: 'script-retry',
      error: 'TypeError',
    });
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('records generic failure for unexpected errors once nextRunAt has passed', async () => {
    const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    mocks.scriptFind
      .mockReturnValueOnce(
        chainLean([
          {
            _id: 'script-expired',
            schedule: {
              intervalMinutes: 10,
              enabled: true,
              requestedBy: 'alice',
              pendingRunId: 'pending-expired',
              pendingScheduledFor: dueAt,
              nextRunAt: now,
            },
          },
        ])
      )
      .mockReturnValueOnce(chainLean([]));
    mocks.findRun.mockReturnValue(chainLean(null));
    mocks.findScript.mockReturnValue({
      findOne: vi.fn(() => chainLean({ _id: 'script-expired' })),
      updateOne,
    });
    mocks.enqueueRun.mockRejectedValueOnce('string failure');

    await enqueueDueSchedules(now, new AbortController().signal);

    expect(mocks.warn).toHaveBeenCalledWith('Could not dispatch a scheduled script', {
      scriptId: 'script-expired',
      error: 'UnknownError',
    });
    expect(updateOne).toHaveBeenCalledWith(
      { 'schedule.pendingRunId': 'pending-expired' },
      {
        $set: {
          'schedule.lastOutcome': 'failed',
          'schedule.lastError': 'The worker could not queue this run.',
        },
        $unset: { 'schedule.pendingRunId': 1, 'schedule.pendingScheduledFor': 1 },
      },
      { timestamps: false }
    );
  });

  it('claims due interval schedules advancing past missed slots and dispatches them', async () => {
    const updateOne = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    // dueAt = 23:15, now = 23:40, interval = 10 min -> elapsed 25 min -> +30 min = 23:45
    const expectedNextRunAt = new Date('2026-12-27T23:45:00.000Z');
    const claimedSchedule = {
      intervalMinutes: 10,
      enabled: true,
      requestedBy: 'alice',
      nextRunAt: expectedNextRunAt,
      lastAttemptAt: now,
      lastOutcome: 'pending',
      pendingRunId: 'run-uuid-1',
      pendingScheduledFor: dueAt,
    };
    const findOneAndUpdate = vi.fn(() => chainLean({ schedule: claimedSchedule }));
    mocks.scriptFind.mockReturnValueOnce(chainLean([])).mockReturnValueOnce(
      chainLean([
        {
          _id: 'script-interval',
          schedule: {
            intervalMinutes: 10,
            enabled: true,
            requestedBy: 'alice',
            nextRunAt: dueAt,
          },
        },
        {
          _id: 'script-no-next',
          schedule: {
            intervalMinutes: 10,
            enabled: true,
            requestedBy: 'alice',
          },
        },
      ])
    );
    mocks.findRun.mockReturnValue(chainLean(null));
    mocks.findScript.mockReturnValue({
      findOneAndUpdate,
      findOne: vi.fn(() => chainLean({ _id: 'script-interval' })),
      updateOne,
    });

    await enqueueDueSchedules(now, new AbortController().signal);

    expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        'schedule.enabled': true,
        'schedule.nextRunAt': dueAt,
        'schedule.intervalMinutes': 10,
        'schedule.calendar': { $exists: false },
        'schedule.pendingRunId': null,
      },
      {
        $set: {
          'schedule.nextRunAt': expectedNextRunAt,
          'schedule.lastAttemptAt': now,
          'schedule.lastOutcome': 'pending',
          'schedule.pendingRunId': 'run-uuid-1',
          'schedule.pendingScheduledFor': dueAt,
        },
        $unset: { 'schedule.lastError': 1 },
      },
      { returnDocument: 'after', timestamps: false }
    );
    expect(mocks.enqueueRun).toHaveBeenCalledWith(
      { id: 'run-uuid-1', scriptId: 'script-interval' },
      'alice',
      dueAt
    );
  });

  it('claims due calendar schedules using nextCalendarRun and ignores lost claim races', async () => {
    const nextCalendarDate = new Date('2026-12-28T09:30:00.000Z');
    mocks.nextCalendarRun.mockReturnValue(nextCalendarDate);
    const findOneAndUpdate = vi.fn(() => chainLean(null));
    mocks.scriptFind.mockReturnValueOnce(chainLean([])).mockReturnValueOnce(
      chainLean([
        {
          _id: 'script-cal',
          schedule: {
            calendar: CALENDAR,
            enabled: true,
            requestedBy: 'alice',
            nextRunAt: dueAt,
          },
        },
      ])
    );
    mocks.findScript.mockReturnValue({ findOneAndUpdate });

    await enqueueDueSchedules(now, new AbortController().signal);

    expect(mocks.nextCalendarRun).toHaveBeenCalledWith(CALENDAR, now);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        'schedule.enabled': true,
        'schedule.nextRunAt': dueAt,
        'schedule.calendar.frequency': 'daily',
        'schedule.calendar.time': '09:30',
        'schedule.calendar.timeZone': 'UTC',
        'schedule.pendingRunId': null,
      },
      {
        $set: {
          'schedule.nextRunAt': nextCalendarDate,
          'schedule.lastAttemptAt': now,
          'schedule.lastOutcome': 'pending',
          'schedule.pendingRunId': 'run-uuid-1',
          'schedule.pendingScheduledFor': dueAt,
        },
        $unset: { 'schedule.lastError': 1 },
      },
      { returnDocument: 'after', timestamps: false }
    );
    expect(mocks.enqueueRun).not.toHaveBeenCalled();
  });

  it('stops processing pending and due schedules when the abort signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    mocks.scriptFind.mockReturnValueOnce(
      chainLean([
        {
          _id: 'script-aborted',
          schedule: {
            intervalMinutes: 10,
            enabled: true,
            requestedBy: 'alice',
            pendingRunId: 'pending-aborted',
            pendingScheduledFor: dueAt,
          },
        },
      ])
    );

    await enqueueDueSchedules(now, controller.signal);

    expect(mocks.scriptFind).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueRun).not.toHaveBeenCalled();
  });
});
