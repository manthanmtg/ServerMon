import type { CronJob } from '../types';

export type FilterSource = 'all' | 'user' | 'system';
export type FilterStatus = 'all' | 'active' | 'disabled';
export type SortField = 'command' | 'expression' | 'user' | 'source' | 'nextRun';
export type SortDir = 'asc' | 'desc';

export interface CronJobWithNextRun extends CronJob {
  nextRunTimestamp: number;
}

export interface CronJobFilters {
  source: FilterSource;
  status: FilterStatus;
  search: string;
  sortField: SortField;
  sortDir: SortDir;
}

const sortComparators: Record<SortField, (a: CronJobWithNextRun, b: CronJobWithNextRun) => number> =
  {
    command: (a, b) => a.command.localeCompare(b.command),
    expression: (a, b) => a.expression.localeCompare(b.expression),
    user: (a, b) => a.user.localeCompare(b.user),
    source: (a, b) => a.source.localeCompare(b.source),
    nextRun: (a, b) => a.nextRunTimestamp - b.nextRunTimestamp,
  };

/**
 * Attach the parsed first-run timestamp used for next-run sorting. Jobs with no
 * scheduled run sort last.
 */
export function withNextRunTimestamps(jobs: CronJob[]): CronJobWithNextRun[] {
  return jobs.map((job) => {
    const parsed = job.nextRuns[0] ? Date.parse(job.nextRuns[0]) : Number.NaN;
    return {
      ...job,
      nextRunTimestamp: Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY,
    };
  });
}

/**
 * Filter, search, and sort cron jobs. Returns plain {@link CronJob} rows with
 * the internal `nextRunTimestamp` helper stripped.
 */
export function filterCronJobs(
  jobs: CronJobWithNextRun[],
  { source, status, search, sortField, sortDir }: CronJobFilters
): CronJob[] {
  let list = jobs;

  if (source !== 'all') {
    list = list.filter((job) =>
      source === 'user' ? job.source === 'user' : job.source !== 'user'
    );
  }

  if (status !== 'all') {
    list = list.filter((job) => (status === 'active' ? job.enabled : !job.enabled));
  }

  if (search) {
    const q = search.toLowerCase();
    list = list.filter(
      (job) =>
        job.command.toLowerCase().includes(q) ||
        job.expression.toLowerCase().includes(q) ||
        job.user.toLowerCase().includes(q) ||
        job.comment?.toLowerCase().includes(q) ||
        job.description?.toLowerCase().includes(q)
    );
  }

  const compare = sortComparators[sortField];
  const sorted = [...list].sort((a, b) => (sortDir === 'asc' ? compare(a, b) : -compare(a, b)));

  return sorted.map(({ nextRunTimestamp: _nextRunTimestamp, ...job }) => job);
}
