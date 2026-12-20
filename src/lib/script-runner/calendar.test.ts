import { describe, expect, it } from 'vitest';
import { calendarTimePattern, isNamedTimeZone, nextCalendarRun } from './calendar';

const daily = { frequency: 'daily' as const, time: '07:00', timeZone: 'Asia/Kolkata' };

describe('calendarTimePattern', () => {
  it.each(['00:00', '07:05', '12:30', '23:59'])('accepts valid 24-hour time %s', (value) => {
    expect(calendarTimePattern.test(value)).toBe(true);
  });

  it.each(['24:00', '12:60', '7:00', '07:5', '07:00:00', '07:00 AM', '', 'ab:cd'])(
    'rejects invalid 24-hour time %s',
    (value) => {
      expect(calendarTimePattern.test(value)).toBe(false);
    }
  );
});

describe('isNamedTimeZone', () => {
  it.each(['UTC', 'Asia/Kolkata', 'America/Argentina/Buenos_Aires', 'Etc/GMT+5', 'Etc/GMT-2'])(
    'accepts valid named timezone %s',
    (zone) => {
      expect(isNamedTimeZone(zone)).toBe(true);
    }
  );

  it.each([
    '',
    'Mars/Olympus',
    '+05:30',
    '-04:00',
    '/UTC',
    'UTC/',
    'America//New_York',
    'America/New York',
    '0UTC',
  ])('rejects invalid or unnamed timezone %s', (zone) => {
    expect(isNamedTimeZone(zone)).toBe(false);
  });
});

describe('Script Runner calendar schedules', () => {
  it('uses the selected timezone and advances strictly past the reference time', () => {
    expect(nextCalendarRun(daily, new Date('2026-11-20T23:00:00Z')).toISOString()).toBe(
      '2026-11-21T01:30:00.000Z'
    );
    expect(nextCalendarRun(daily, new Date('2026-11-21T01:30:00Z')).toISOString()).toBe(
      '2026-11-22T01:30:00.000Z'
    );
  });

  it('handles sub-second boundaries around the scheduled instant', () => {
    expect(nextCalendarRun(daily, new Date('2026-11-21T01:29:59.999Z')).toISOString()).toBe(
      '2026-11-21T01:30:00.000Z'
    );
    expect(nextCalendarRun(daily, new Date('2026-11-21T01:30:00.001Z')).toISOString()).toBe(
      '2026-11-22T01:30:00.000Z'
    );
  });

  it('handles midnight and end-of-day schedules in negative UTC offsets', () => {
    const midnight = {
      frequency: 'daily' as const,
      time: '00:00',
      timeZone: 'America/Los_Angeles',
    };
    expect(nextCalendarRun(midnight, new Date('2026-01-10T07:59:00Z')).toISOString()).toBe(
      '2026-01-10T08:00:00.000Z'
    );
    const late = { frequency: 'daily' as const, time: '23:59', timeZone: 'America/Los_Angeles' };
    expect(nextCalendarRun(late, new Date('2026-01-10T08:00:00Z')).toISOString()).toBe(
      '2026-01-11T07:59:00.000Z'
    );
  });

  it('skips weekends in the schedule timezone', () => {
    const weekdays = { ...daily, frequency: 'weekdays' as const, timeZone: 'Pacific/Auckland' };
    expect(nextCalendarRun(weekdays, new Date('2026-11-20T12:00:00Z')).toISOString()).toBe(
      '2026-11-22T18:00:00.000Z'
    );
  });

  it('keeps Friday runs before cutoff and advances Saturday or Sunday to Monday', () => {
    const weekdays = { frequency: 'weekdays' as const, time: '09:00', timeZone: 'UTC' };
    expect(nextCalendarRun(weekdays, new Date('2026-11-20T08:30:00Z')).toISOString()).toBe(
      '2026-11-20T09:00:00.000Z'
    );
    expect(nextCalendarRun(weekdays, new Date('2026-11-21T10:00:00Z')).toISOString()).toBe(
      '2026-11-23T09:00:00.000Z'
    );
    expect(nextCalendarRun(weekdays, new Date('2026-11-22T10:00:00Z')).toISOString()).toBe(
      '2026-11-23T09:00:00.000Z'
    );
  });

  it('skips missing local times and runs only once at repeated local times', () => {
    const spring = { ...daily, time: '02:30', timeZone: 'America/New_York' };
    expect(nextCalendarRun(spring, new Date('2026-03-08T00:00:00Z')).toISOString()).toBe(
      '2026-03-09T06:30:00.000Z'
    );
    const fall = { ...spring, time: '01:30' };
    expect(nextCalendarRun(fall, new Date('2026-11-01T00:00:00Z')).toISOString()).toBe(
      '2026-11-01T05:30:00.000Z'
    );
    expect(nextCalendarRun(fall, new Date('2026-11-01T05:30:00Z')).toISOString()).toBe(
      '2026-11-02T06:30:00.000Z'
    );
  });

  it('handles spring-forward and fall-back transitions when starting inside the DST window', () => {
    const spring = { ...daily, time: '02:30', timeZone: 'America/New_York' };
    expect(nextCalendarRun(spring, new Date('2026-03-08T07:00:00Z')).toISOString()).toBe(
      '2026-03-09T06:30:00.000Z'
    );
    const fall = { ...spring, time: '01:30' };
    // Second occurrence of 01:30 EDT/EST (06:30Z) must not re-fire the same day.
    expect(nextCalendarRun(fall, new Date('2026-11-01T06:00:00Z')).toISOString()).toBe(
      '2026-11-02T06:30:00.000Z'
    );
  });
});
