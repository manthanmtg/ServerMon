import { describe, it, expect } from 'vitest';
import type { CronJob } from '../types';
import { filterCronJobs, withNextRunTimestamps } from './jobFiltering';

function makeJob(overrides: Partial<CronJob> = {}): CronJob {
  return {
    id: 'job-1',
    minute: '0',
    hour: '0',
    dayOfMonth: '*',
    month: '*',
    dayOfWeek: '*',
    command: 'echo hello',
    expression: '0 0 * * *',
    user: 'root',
    source: 'user',
    enabled: true,
    nextRuns: [],
    ...overrides,
  };
}

const defaultFilters = {
  source: 'all' as const,
  status: 'all' as const,
  search: '',
  sortField: 'command' as const,
  sortDir: 'asc' as const,
};

describe('withNextRunTimestamps', () => {
  it('parses the first scheduled run into a timestamp', () => {
    const [job] = withNextRunTimestamps([
      makeJob({ nextRuns: ['2026-12-13T06:00:00.000Z', '2026-12-13T07:00:00.000Z'] }),
    ]);
    expect(job.nextRunTimestamp).toBe(Date.parse('2026-12-13T06:00:00.000Z'));
  });

  it('sorts jobs without a scheduled run last', () => {
    const [noRun] = withNextRunTimestamps([makeJob({ nextRuns: [] })]);
    expect(noRun.nextRunTimestamp).toBe(Number.POSITIVE_INFINITY);
  });

  it('treats unparseable run timestamps as no scheduled run', () => {
    const [job] = withNextRunTimestamps([makeJob({ nextRuns: ['not-a-date'] })]);
    expect(job.nextRunTimestamp).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('filterCronJobs', () => {
  const jobs = withNextRunTimestamps([
    makeJob({
      id: 'a',
      command: 'backup db',
      user: 'root',
      enabled: true,
      nextRuns: ['2026-01-01T00:00:00.000Z'],
    }),
    makeJob({
      id: 'b',
      command: 'php artisan schedule:run',
      user: 'www-data',
      enabled: false,
      nextRuns: ['2026-01-02T00:00:00.000Z'],
    }),
    makeJob({
      id: 'c',
      command: 'rotate logs',
      user: 'root',
      enabled: true,
      source: 'system',
      nextRuns: [],
    }),
  ]);

  it('filters by user vs system source', () => {
    expect(filterCronJobs(jobs, { ...defaultFilters, source: 'user' }).map((j) => j.id)).toEqual([
      'a',
      'b',
    ]);
    expect(filterCronJobs(jobs, { ...defaultFilters, source: 'system' }).map((j) => j.id)).toEqual([
      'c',
    ]);
  });

  it('filters by enabled status', () => {
    expect(filterCronJobs(jobs, { ...defaultFilters, status: 'active' }).map((j) => j.id)).toEqual([
      'a',
      'c',
    ]);
    expect(
      filterCronJobs(jobs, { ...defaultFilters, status: 'disabled' }).map((j) => j.id)
    ).toEqual(['b']);
  });

  it('searches across command, expression, user, comment, and description', () => {
    const searched = withNextRunTimestamps([
      makeJob({ id: 'hit-comment', command: 'run job', comment: 'nightly prune' }),
      makeJob({ id: 'hit-desc', command: 'run job', description: 'rotate cache' }),
      makeJob({ id: 'miss', command: 'run job' }),
    ]);
    expect(
      filterCronJobs(searched, { ...defaultFilters, search: 'prune' }).map((j) => j.id)
    ).toEqual(['hit-comment']);
    expect(
      filterCronJobs(searched, { ...defaultFilters, search: 'CACHE' }).map((j) => j.id)
    ).toEqual(['hit-desc']);
    expect(filterCronJobs(searched, { ...defaultFilters, search: 'www-data' })).toEqual([]);
  });

  it('sorts by next run with unscheduled jobs last, stripping the internal timestamp', () => {
    const sorted = filterCronJobs(jobs, {
      ...defaultFilters,
      sortField: 'nextRun',
      sortDir: 'asc',
    });
    expect(sorted.map((j) => j.id)).toEqual(['a', 'b', 'c']);
    for (const job of sorted) {
      expect('nextRunTimestamp' in job).toBe(false);
    }
  });

  it('applies descending sort, mirroring the previous inline behavior', () => {
    const sorted = filterCronJobs(jobs, {
      ...defaultFilters,
      sortField: 'nextRun',
      sortDir: 'desc',
    });
    // Descending flips all comparators, so unscheduled jobs (Infinity) come first,
    // same as the original inline implementation on CronsPage.
    expect(sorted.map((j) => j.id)).toEqual(['c', 'b', 'a']);
  });
});
